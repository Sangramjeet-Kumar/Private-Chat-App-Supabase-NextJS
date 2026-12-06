import type { Message } from '@/lib/types'
import type { createClient } from './client'

export type OutgoingMessage = Pick<Message, 'id' | 'chat_id' | 'sender_id' | 'content'>

type SendResult =
  | { kind: 'sent'; message: Message }
  | { kind: 'retry' }
  | { kind: 'failed'; reason: string }

function failure(status: number, code?: string): SendResult {
  if (status === 403 || code === '42501') {
    return { kind: 'failed', reason: 'You no longer have permission to send this message.' }
  }
  if (status === 0 || status === 401 || status === 408 || status === 429 || status >= 500) {
    return { kind: 'retry' }
  }
  return { kind: 'failed', reason: 'The server rejected this message.' }
}

async function withRequestTimeout<T>(
  signal: AbortSignal,
  request: (signal: AbortSignal) => PromiseLike<T>,
): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(abort, 10_000)
  try {
    return await request(controller.signal)
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

export function matchesOutgoingMessage(expected: OutgoingMessage, stored: Message): boolean {
  return stored.id === expected.id && stored.chat_id === expected.chat_id &&
    stored.sender_id === expected.sender_id && stored.content === expected.content
}

export async function sendMessageOnce(
  supabase: ReturnType<typeof createClient>,
  { id, chat_id, sender_id, content }: OutgoingMessage,
  accessToken: string,
  signal: AbortSignal,
): Promise<SendResult> {
  const outgoing = { id, chat_id, sender_id, content }
  let writeFailure: SendResult | undefined
  if (signal.aborted) return { kind: 'retry' }

  try {
    const { data, error, status } = await withRequestTimeout(signal, (requestSignal) => supabase
      .from('messages')
      .upsert(outgoing, { onConflict: 'id', ignoreDuplicates: true })
      .select()
      .setHeader('Authorization', `Bearer ${accessToken}`)
      .abortSignal(requestSignal)
      .maybeSingle<Message>())

    if (data && matchesOutgoingMessage(outgoing, data)) return { kind: 'sent', message: data }
    if (error) writeFailure = failure(status, error.code)
  } catch {
    // The write may have committed before the connection failed.
    writeFailure = { kind: 'retry' }
  }

  if (signal.aborted) return { kind: 'retry' }
  try {
    // A duplicate insert returns no row. Resolve it with a fresh, RLS-scoped read.
    const { data, error, status } = await withRequestTimeout(signal, (requestSignal) => supabase
      .from('messages')
      .select()
      .eq('id', id)
      .eq('chat_id', chat_id)
      .eq('sender_id', sender_id)
      .setHeader('Authorization', `Bearer ${accessToken}`)
      .abortSignal(requestSignal)
      .maybeSingle<Message>())

    if (data && matchesOutgoingMessage(outgoing, data)) return { kind: 'sent', message: data }
    if (writeFailure?.kind === 'failed') return writeFailure
    if (error) return failure(status, error.code)
    return writeFailure ?? { kind: 'failed', reason: 'Could not verify this message on the server.' }
  } catch {
    return writeFailure?.kind === 'failed' ? writeFailure : { kind: 'retry' }
  }
}
