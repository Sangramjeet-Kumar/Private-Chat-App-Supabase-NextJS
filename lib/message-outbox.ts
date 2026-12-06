import type { Message } from './types'
import { addOutboxEntry, changeOutboxEntry, loadOutbox, type OutboxEntry } from './message-outbox-db'
import type { createClient } from './supabase/client'
import { matchesOutgoingMessage, sendMessageOnce } from './supabase/send-message'

type Snapshot = {
  entries: OutboxEntry[]
  confirmed: Message[]
  sendingId: string | null
}

type Session = { token: string; controller: AbortController }

const emptySnapshot: Snapshot = { entries: [], confirmed: [], sendingId: null }
const maxRetryDelay = 30_000

function ordered(entries: OutboxEntry[]): OutboxEntry[] {
  return entries.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
}

export function createMessageOutbox(client: ReturnType<typeof createClient>, userId: string) {
  let snapshot = emptySnapshot
  let session: Session | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let channel: BroadcastChannel | undefined
  let paused = false
  let running = false
  let wakeRequested = false
  let entryRevision = 0
  let reconnectedAt = 0
  const listeners = new Set<() => void>()

  function emit(next: Snapshot) {
    snapshot = next
    listeners.forEach((listener) => listener())
  }

  function deactivate() {
    session?.controller.abort()
    session = undefined
    clearTimeout(timer)
    wakeRequested = false
    emit(emptySnapshot)
  }

  function wake(delay = 0) {
    if (!session) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (running) wakeRequested = true
      else void drain()
    }, delay)
  }

  function remember(message: Message) {
    const previous = snapshot.confirmed.find((item) => item.id === message.id)
    const confirmed = { ...message, seen_at: previous?.seen_at ?? message.seen_at }
    emit({
      ...snapshot,
      confirmed: previous
        ? snapshot.confirmed.map((item) => item.id === message.id ? confirmed : item)
        : [...snapshot.confirmed, confirmed],
    })
  }

  async function confirm(message: Message, active: Session) {
    const removed = await changeOutboxEntry(userId, message.id, (entry) =>
      session === active && matchesOutgoingMessage(entry, message) ? null : undefined)
    if (session !== active || !removed) return false
    entryRevision++
    remember(message)
    emit({ ...snapshot, entries: snapshot.entries.filter((entry) => entry.id !== message.id) })
    channel?.postMessage({
      kind: 'confirmed', id: message.id, created_at: message.created_at, seen_at: message.seen_at,
    })
    return true
  }

  async function drain() {
    const active = session
    if (!active || running) return
    running = true
    try {
      while (session === active) {
        const revision = entryRevision
        const entries = ordered(await loadOutbox(userId))
        if (session !== active) return
        if (revision !== entryRevision) continue
        emit({ ...snapshot, entries })

        if (!navigator.onLine) return

        // Keep FIFO within each chat. A delayed message need not block other chats.
        const perChat = new Map<string, OutboxEntry>()
        for (const entry of entries) {
          if (!entry.failure && !perChat.has(entry.chat_id)) perChat.set(entry.chat_id, entry)
        }
        const candidates = [...perChat.values()]
        const now = Date.now()
        const entry = candidates.find((item) => item.nextAttemptAt <= now ||
          (item.lastAttemptAt !== undefined && item.lastAttemptAt < reconnectedAt))
        if (!entry) {
          if (candidates.length) wake(Math.min(...candidates.map((item) => item.nextAttemptAt)) - now)
          return
        }

        emit({ ...snapshot, sendingId: entry.id })
        const result = await sendMessageOnce(client, entry, active.token, active.controller.signal)
        if (session !== active) return
        if (result.kind === 'sent') {
          const removed = await confirm(result.message, active)
          // Another tab or Realtime may already have removed the persisted entry.
          if (session === active && !removed) remember(result.message)
        } else {
          const attempts = Math.min(entry.attempts + 1, 6)
          const changed = await changeOutboxEntry(userId, entry.id, (current) => {
            if (session !== active || current.attempts !== entry.attempts ||
                current.nextAttemptAt !== entry.nextAttemptAt || current.failure) return
            const lastAttemptAt = Date.now()
            return {
              ...current,
              attempts,
              lastAttemptAt,
              nextAttemptAt: lastAttemptAt + Math.min(1000 * 2 ** (attempts - 1), maxRetryDelay),
              failure: result.kind === 'failed' ? result.reason : undefined,
            }
          })
          if (session === active && changed) {
            entryRevision++
            channel?.postMessage({ kind: 'changed' })
          }
        }
        if (session === active) emit({ ...snapshot, sendingId: null })
      }
    } catch {
      // Keep the row durable if a local read or acknowledgement fails.
      if (session === active) {
        emit({ ...snapshot, sendingId: null })
        wake(5000)
      }
    } finally {
      running = false
      if (wakeRequested) {
        wakeRequested = false
        wake()
      }
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => emptySnapshot,
    start() {
      paused = false
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(`privychat-outbox:${userId}`)
        channel.onmessage = ({ data }) => {
          if (data?.kind === 'logout') {
            paused = true
            deactivate()
          } else if (session && data?.kind === 'confirmed') {
            const entry = snapshot.entries.find((item) => item.id === data.id)
            if (entry && typeof data.created_at === 'string' &&
                (typeof data.seen_at === 'string' || data.seen_at === null)) {
              remember({ ...entry, created_at: data.created_at, seen_at: data.seen_at })
            }
            wake()
          } else if (data?.kind === 'changed') wake()
        }
      }
      const { data: { subscription } } = client.auth.onAuthStateChange((event, current) => {
        if (event === 'SIGNED_OUT' || (current && current.user.id !== userId)) paused = true
        if (paused || !current || current.user.id !== userId) {
          deactivate()
          return
        }
        if (session) session.token = current.access_token
        else session = { token: current.access_token, controller: new AbortController() }
        wake()
      })
      const online = () => {
        reconnectedAt = Date.now()
        wake()
      }
      window.addEventListener('online', online)
      return () => {
        subscription.unsubscribe()
        window.removeEventListener('online', online)
        channel?.close()
        channel = undefined
        deactivate()
      }
    },
    pauseForLogout() {
      paused = true
      channel?.postMessage({ kind: 'logout' })
      deactivate()
    },
    async enqueue(chatId: string, content: string) {
      const active = session
      if (!active) throw new Error('Sign in before queuing messages.')
      const entry: OutboxEntry = {
        id: crypto.randomUUID(),
        chat_id: chatId,
        sender_id: userId,
        content,
        created_at: new Date().toISOString(),
        attempts: 0,
        nextAttemptAt: 0,
      }
      await addOutboxEntry(entry)
      if (session !== active) return
      entryRevision++
      emit({ ...snapshot, entries: ordered([...snapshot.entries.filter((item) => item.id !== entry.id), entry]) })
      channel?.postMessage({ kind: 'changed' })
      wake()
    },
    async retry(id: string) {
      const active = session
      if (!active) return
      const changed = await changeOutboxEntry(userId, id, (entry) =>
        session === active && entry.failure
          ? { ...entry, attempts: 0, nextAttemptAt: 0, failure: undefined }
          : undefined)
      if (session !== active || !changed) return
      entryRevision++
      channel?.postMessage({ kind: 'changed' })
      wake()
    },
    async reconcile(message: Message) {
      if (session && message.sender_id === userId) await confirm(message, session)
    },
  }
}
