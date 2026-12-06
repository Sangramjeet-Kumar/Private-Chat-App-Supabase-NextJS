'use client'
/**
 * components/ChatWindow.tsx
 *
 * Full real-time 1:1 chat window. Handles:
 *  - Rendering message history with auto-scroll
 *  - Real-time new messages (postgres_changes INSERT)
 *  - Sending messages (optimistic UI, direct client insert)
 *  - Typing indicator (Supabase Broadcast "typing" event)
 *  - Online presence (Supabase Presence)
 *  - Ephemeral emoji reactions (Supabase Broadcast "reaction" event)
 *  - Marking messages as seen (seen_at update)
 *  - Mobile-first layout with back button
 */

import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Send } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { connectPrivateRealtime, emojiOptions, isUuid, subscribeRealtime } from '@/lib/supabase/realtime'
import { cn } from '@/lib/utils'
import { MessageBubble } from '@/components/MessageBubble'
import { TypingIndicator } from '@/components/TypingIndicator'
import { PresenceIndicator } from '@/components/PresenceIndicator'
import type { Message, MessageWithSender, Profile } from '@/lib/types'

// ── Types ─────────────────────────────────────────────────────────────────────

interface Props {
  chatId: string
  currentUser: Profile
  otherUser: Profile
  initialMessages: MessageWithSender[]
}

// Reactions: messageId → emoji → Set<userId>
type ReactionsMap = Map<string, Map<string, Set<string>>>

// ── Component ─────────────────────────────────────────────────────────────────

export default function ChatWindow({
  chatId,
  currentUser,
  otherUser,
  initialMessages,
}: Props) {
  const router = useRouter()
  // Use a ref to keep a stable Supabase client across renders
  const supabaseRef = useRef(createClient())
  const supabase = supabaseRef.current

  // ── State ────────────────────────────────────────────────────────────────
  const [messages, setMessages] = useState<MessageWithSender[]>(initialMessages)
  const [inputValue, setInputValue] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [isOtherTyping, setIsOtherTyping] = useState(false)
  const [isOtherOnline, setIsOtherOnline] = useState(false)
  const [reactions, setReactions] = useState<ReactionsMap>(new Map())

  // ── Refs ─────────────────────────────────────────────────────────────────
  const bottomRef = useRef<HTMLDivElement>(null)
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)
  const outgoingTypingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const incomingTypingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const otherUserInitials = (otherUser.full_name ?? otherUser.username)
    .split(' ')
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)

  // ── Scroll to bottom ──────────────────────────────────────────────────────
  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    bottomRef.current?.scrollIntoView({ behavior, block: 'end' })
  }, [])

  useEffect(() => {
    scrollToBottom('instant')
  }, [scrollToBottom])

  useEffect(() => {
    scrollToBottom()
  }, [messages.length, isOtherTyping, scrollToBottom])

  // ── Mark messages as seen ─────────────────────────────────────────────────
  const markSeen = useCallback(
    async (msgIds: string[]) => {
      if (!msgIds.length) return
      await supabaseRef.current
        .from('messages')
        .update({ seen_at: new Date().toISOString() })
        .in('id', msgIds)
        .neq('sender_id', currentUser.id)
        .is('seen_at', null)
    },
    [currentUser.id]
  )

  // Mark initial unseen messages on mount
  useEffect(() => {
    const unseen = initialMessages
      .filter((m) => m.sender_id !== currentUser.id && !m.seen_at)
      .map((m) => m.id)
    markSeen(unseen)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const receiveReaction = useEffectEvent((payload: unknown) => {
    if (!payload || typeof payload !== 'object' ||
        !('messageId' in payload) || !('emoji' in payload) || !('action' in payload)) return
    const { messageId, emoji, action } = payload
    if (!isUuid(messageId) || !messages.some((message) => message.id === messageId) ||
        typeof emoji !== 'string' || !emojiOptions.some((allowed) => allowed === emoji) ||
        (action !== 'add' && action !== 'remove')) return

    setReactions((prev) => {
      const next = new Map(prev)
      const msgMap = new Map(next.get(messageId) ?? [])
      const users = new Set(msgMap.get(emoji) ?? [])
      if (action === 'add') users.add(otherUser.id)
      else users.delete(otherUser.id)
      if (users.size) msgMap.set(emoji, users)
      else msgMap.delete(emoji)
      if (msgMap.size) next.set(messageId, msgMap)
      else next.delete(messageId)
      return next
    })
  })

  // Each participant can publish only on their own topic. The sender of an
  // incoming event is the peer named in its topic, independent of its payload.
  useEffect(() => {
    const sb = supabaseRef.current
    const ownTopic = `chat:${chatId}:${currentUser.id}`
    const peerTopic = `chat:${chatId}:${otherUser.id}`
    const disconnect = connectPrivateRealtime(sb, currentUser.id, [ownTopic, peerTopic], (open, isActive) => {
      const channel = open(ownTopic, { presence: { enabled: true } })
      const peerChannel = open(peerTopic)

      // 1. New messages (postgres_changes)
      channel.on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `chat_id=eq.${chatId}`,
        },
        async (payload) => {
          const raw = payload.new as Message
          if (!isActive() || raw.chat_id !== chatId || !isUuid(raw.id) ||
              (raw.sender_id !== currentUser.id && raw.sender_id !== otherUser.id) ||
              typeof raw.content !== 'string' || typeof raw.created_at !== 'string') return

          // Attach sender profile
          let sender: Profile = otherUser
          if (raw.sender_id === currentUser.id) sender = currentUser

          const msg: MessageWithSender = { ...raw, sender }

          setMessages((prev) => {
            // De-duplicate: skip if real id exists, OR replace optimistic temp message
            if (prev.some((m) => m.id === msg.id)) return prev
            // Remove any temp message with same content from same sender (optimistic)
            const withoutOptimistic = prev.filter(
              (m) => !(m.id.startsWith('temp-') && m.sender_id === msg.sender_id && m.content === msg.content)
            )
            return [...withoutOptimistic, msg]
          })

          // Mark as seen if from other user
          if (raw.sender_id !== currentUser.id) {
            await markSeen([raw.id])
          }
        }
      )

      // 2. Seen_at updates (to show double-check on our messages)
      channel.on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `chat_id=eq.${chatId}`,
        },
        (payload) => {
          const updated = payload.new as Message
          if (isActive() && updated.chat_id === chatId && isUuid(updated.id) &&
              typeof updated.seen_at === 'string') {
            setMessages((prev) =>
              prev.map((m) => (m.id === updated.id ? { ...m, seen_at: updated.seen_at } : m))
            )
          }
        }
      )

      // 3. Typing broadcast
      peerChannel.on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!isActive() || typeof payload?.isTyping !== 'boolean') return
        if (incomingTypingTimeout.current) clearTimeout(incomingTypingTimeout.current)
        setIsOtherTyping(payload.isTyping)
        if (payload.isTyping) {
          incomingTypingTimeout.current = setTimeout(() => setIsOtherTyping(false), 3000)
        }
      })
      peerChannel.on('broadcast', { event: 'reaction' }, ({ payload }) => {
        if (isActive()) receiveReaction(payload)
      })
      peerChannel.on('presence', { event: 'sync' }, () => {
        if (isActive()) setIsOtherOnline(Object.values(peerChannel.presenceState()).some((entries) => entries.length > 0))
      })

      subscribeRealtime(peerChannel, (status) => {
        if (isActive() && status !== 'SUBSCRIBED') {
          setIsOtherOnline(false)
          setIsOtherTyping(false)
        }
      })
      subscribeRealtime(channel, (status) => {
        if (!isActive()) return
        channelRef.current = status === 'SUBSCRIBED' ? channel : null
        if (status === 'SUBSCRIBED') {
          void channel.track({}).then((result) => {
            if (isActive() && result !== 'ok') console.warn('Could not publish Realtime presence.', result)
          }).catch(() => {
            if (isActive()) console.warn('Could not publish Realtime presence.')
          })
        }
      })
    })

    return () => {
      if (outgoingTypingTimeout.current) clearTimeout(outgoingTypingTimeout.current)
      if (incomingTypingTimeout.current) clearTimeout(incomingTypingTimeout.current)
      channelRef.current = null
      disconnect()
    }
  }, [chatId, currentUser.id, otherUser.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Typing broadcast ───────────────────────────────────────────────────────
  const sendTypingEvent = useCallback(
    (isTyping: boolean) => {
      void channelRef.current?.send({
        type: 'broadcast',
        event: 'typing',
        payload: { isTyping },
      }).catch(() => console.warn('Could not send typing status.'))
    },
    []
  )

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputValue(e.target.value)

    // Auto-resize textarea
    e.target.style.height = 'auto'
    e.target.style.height = Math.min(e.target.scrollHeight, 120) + 'px'

    // Send typing start; debounce stop
    sendTypingEvent(true)
    if (outgoingTypingTimeout.current) clearTimeout(outgoingTypingTimeout.current)
    outgoingTypingTimeout.current = setTimeout(() => sendTypingEvent(false), 2000)
  }

  // ── Send message ──────────────────────────────────────────────────────────
  const sendMessage = useCallback(async () => {
    const content = inputValue.trim()
    if (!content || isSending) return

    setIsSending(true)
    setInputValue('')
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
    sendTypingEvent(false)

    // Optimistic message (temp id)
    const tempId = `temp-${Date.now()}`
    const optimistic: MessageWithSender = {
      id: tempId,
      chat_id: chatId,
      sender_id: currentUser.id,
      content,
      created_at: new Date().toISOString(),
      seen_at: null,
      sender: currentUser,
    }
    setMessages((prev) => [...prev, optimistic])

    // Insert into Supabase (RLS enforces participant membership)
    const { data, error } = await supabase
      .from('messages')
      .insert({ chat_id: chatId, sender_id: currentUser.id, content })
      .select()
      .single()

    if (error) {
      // Rollback optimistic message on error
      setMessages((prev) => prev.filter((m) => m.id !== tempId))
      console.error('Send failed:', error.message)
    } else if (data) {
      // Replace optimistic with real row
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...data, sender: currentUser } : m))
      )
    }

    setIsSending(false)
    textareaRef.current?.focus()
  }, [inputValue, isSending, chatId, currentUser, sendTypingEvent, supabase])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  // ── Reaction handler ──────────────────────────────────────────────────────
  const handleReaction = useCallback(
    (messageId: string, emoji: string) => {
      if (!isUuid(messageId)) return
      // Update local state
      setReactions((prev) => {
        const next = new Map(prev)
        const msgMap = new Map(next.get(messageId) ?? [])
        const users = new Set(msgMap.get(emoji) ?? [])
        const isRemoving = users.has(currentUser.id)
        if (isRemoving) users.delete(currentUser.id)
        else users.add(currentUser.id)
        msgMap.set(emoji, users)
        next.set(messageId, msgMap)
        return next
      })

      // Broadcast to other user
      void channelRef.current?.send({
        type: 'broadcast',
        event: 'reaction',
        payload: {
          messageId,
          emoji,
          action: reactions.get(messageId)?.get(emoji)?.has(currentUser.id) ? 'remove' : 'add',
        },
      }).catch(() => console.warn('Could not send a reaction.'))
    },
    [currentUser.id, reactions]
  )

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex h-full flex-col bg-background">
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border/60 bg-gradient-to-r from-background via-background to-primary/5 px-3 backdrop-blur-sm">
        {/* Back button (always visible — on desktop closes chat, on mobile goes back) */}
        <Button
          id="chat-back-btn"
          variant="ghost"
          size="icon"
          onClick={() => router.push('/dashboard')}
          className="shrink-0"
          aria-label="Back to dashboard"
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>

        {/* Other user info */}
        <div className="relative shrink-0">
          <Avatar className="h-9 w-9">
            <AvatarImage src={otherUser.avatar_url ?? undefined} />
            <AvatarFallback className="text-sm font-semibold">
              {otherUserInitials}
            </AvatarFallback>
          </Avatar>
          <span className="absolute -bottom-0.5 -right-0.5">
            <PresenceIndicator isOnline={isOtherOnline} />
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {otherUser.full_name ?? `@${otherUser.username}`}
          </p>
          <p className="text-xs text-muted-foreground">
            {isOtherOnline ? (
              <span className="text-emerald-500">Online</span>
            ) : (
              `@${otherUser.username}`
            )}
          </p>
        </div>
      </header>

      {/* ── Messages area ──────────────────────────────────────────────── */}
      <div className="flex flex-1 flex-col overflow-y-auto px-3 py-4">
        {messages.length === 0 && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
            <Avatar className="h-16 w-16">
              <AvatarImage src={otherUser.avatar_url ?? undefined} />
              <AvatarFallback className="text-xl font-bold">
                {otherUserInitials}
              </AvatarFallback>
            </Avatar>
            <p className="text-sm font-medium text-foreground">
              {otherUser.full_name ?? `@${otherUser.username}`}
            </p>
            <p className="text-xs text-muted-foreground">
              This is the beginning of your conversation.
            </p>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          {messages.map((msg, i) => {
            const isOwn = msg.sender_id === currentUser.id
            const prevMsg = messages[i - 1]
            const showAvatar =
              !isOwn && (i === 0 || prevMsg.sender_id !== msg.sender_id)

            const msgReactions = reactions.get(msg.id) ?? new Map<string, Set<string>>()

            return (
              <MessageBubble
                key={msg.id}
                message={msg}
                isOwn={isOwn}
                showAvatar={showAvatar}
                otherUser={otherUser}
                reactions={msgReactions}
                currentUserId={currentUser.id}
                onReaction={handleReaction}
              />
            )
          })}
        </div>

        {/* Typing indicator */}
        {isOtherTyping && (
          <div className="flex items-end gap-2 pt-1">
            <div className="w-8 shrink-0">
              <Avatar className="h-8 w-8">
                <AvatarImage src={otherUser.avatar_url ?? undefined} />
                <AvatarFallback className="text-xs">{otherUserInitials}</AvatarFallback>
              </Avatar>
            </div>
            <div className="rounded-2xl rounded-bl-sm bg-muted px-3 py-2">
              <TypingIndicator />
            </div>
          </div>
        )}

        {/* Scroll anchor */}
        <div ref={bottomRef} className="h-px" />
      </div>

      {/* ── Input area ─────────────────────────────────────────────────── */}
      <div className="shrink-0 border-t border-border bg-background/95 px-3 py-3 backdrop-blur-sm">
        <div className="flex items-end gap-2">
          <div
            className={cn(
              'flex flex-1 items-end rounded-2xl border border-input bg-muted/40 px-3 py-2',
              'focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/20',
              'transition-all duration-200'
            )}
          >
            <textarea
              id="message-input"
              ref={textareaRef}
              rows={1}
              value={inputValue}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              placeholder="Type a message… (Enter to send)"
              disabled={isSending}
              className={cn(
                'max-h-[120px] flex-1 resize-none bg-transparent text-sm leading-relaxed',
                'placeholder:text-muted-foreground focus:outline-none',
                'disabled:cursor-not-allowed disabled:opacity-50'
              )}
              style={{ height: 'auto', minHeight: '24px' }}
            />
          </div>

          <Button
            id="send-message-btn"
            size="icon"
            onClick={sendMessage}
            disabled={!inputValue.trim() || isSending}
            className={cn(
              'h-10 w-10 shrink-0 rounded-full transition-all duration-200',
              inputValue.trim()
                ? 'bg-[var(--send)] text-[var(--send-foreground)] hover:opacity-90 shadow-md shadow-[var(--send)]/30 scale-100'
                : 'bg-muted text-muted-foreground'
            )}
            aria-label="Send message"
          >
            <Send className="h-4 w-4" />
          </Button>
        </div>
        <p className="mt-1.5 text-center text-[10px] text-muted-foreground/60">
          Shift+Enter for new line
        </p>
      </div>
    </div>
  )
}
