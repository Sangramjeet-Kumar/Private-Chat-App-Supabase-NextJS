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

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Send } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { createClient } from '@/lib/supabase/client'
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
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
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
  }, []) // on mount

  useEffect(() => {
    scrollToBottom()
  }, [messages.length, isOtherTyping]) // on new messages / typing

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

  // ── Real-time subscription ────────────────────────────────────────────────
  useEffect(() => {
    const sb = supabaseRef.current
    const channel = sb.channel(`chat:${chatId}`, {
      config: {
        presence: { key: currentUser.id },
        broadcast: { self: false, ack: false },
      },
    })

    channelRef.current = channel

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
        if (updated.seen_at) {
          setMessages((prev) =>
            prev.map((m) => (m.id === updated.id ? { ...m, seen_at: updated.seen_at } : m))
          )
        }
      }
    )

    // 3. Typing broadcast
    channel.on('broadcast', { event: 'typing' }, ({ payload }) => {
      if (payload.userId === currentUser.id) return
      setIsOtherTyping(payload.isTyping as boolean)
      if (payload.isTyping) {
        // Auto-clear after 3s in case stop event is missed
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
        typingTimeoutRef.current = setTimeout(() => setIsOtherTyping(false), 3000)
      }
    })

    // 4. Reaction broadcast
    channel.on('broadcast', { event: 'reaction' }, ({ payload }) => {
      const { messageId, emoji, userId, action } = payload as {
        messageId: string
        emoji: string
        userId: string
        action: 'add' | 'remove'
      }
      setReactions((prev) => {
        const next = new Map(prev)
        const msgMap = new Map(next.get(messageId) ?? [])
        const users = new Set(msgMap.get(emoji) ?? [])
        if (action === 'add') users.add(userId)
        else users.delete(userId)
        msgMap.set(emoji, users)
        next.set(messageId, msgMap)
        return next
      })
    })

    // 5. Presence
    channel.on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState<{ user_id: string }>()
      const online = Object.values(state)
        .flat()
        .some((p) => p.user_id === otherUser.id)
      setIsOtherOnline(online)
    })

    channel.on('presence', { event: 'join' }, ({ key }) => {
      if (key === otherUser.id) setIsOtherOnline(true)
    })

    channel.on('presence', { event: 'leave' }, ({ key }) => {
      if (key === otherUser.id) setIsOtherOnline(false)
    })

    // Subscribe + track own presence
    channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await channel.track({ user_id: currentUser.id })
      }
    })

    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
      sb.removeChannel(channel)
      channelRef.current = null
    }
  }, [chatId, currentUser.id, otherUser.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Typing broadcast ───────────────────────────────────────────────────────
  const sendTypingEvent = useCallback(
    (isTyping: boolean) => {
      channelRef.current?.send({
        type: 'broadcast',
        event: 'typing',
        payload: { userId: currentUser.id, isTyping },
      })
    },
    [currentUser.id]
  )

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputValue(e.target.value)

    // Auto-resize textarea
    e.target.style.height = 'auto'
    e.target.style.height = Math.min(e.target.scrollHeight, 120) + 'px'

    // Send typing start; debounce stop
    sendTypingEvent(true)
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
    typingTimeoutRef.current = setTimeout(() => sendTypingEvent(false), 2000)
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
      channelRef.current?.send({
        type: 'broadcast',
        event: 'reaction',
        payload: {
          messageId,
          emoji,
          userId: currentUser.id,
          action: reactions.get(messageId)?.get(emoji)?.has(currentUser.id) ? 'remove' : 'add',
        },
      })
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
