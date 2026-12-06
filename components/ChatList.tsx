'use client'
/**
 * components/ChatList.tsx
 * List of active 1:1 chats.
 * - Receives initial data from server.
 * - Real-time: subscribes to new messages to update last_message + unread.
 * - Clicking a chat navigates to /chat/[chatId].
 */

import { useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { formatDistanceToNowStrict } from 'date-fns'
import { MessageSquare } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { createClient } from '@/lib/supabase/client'
import { connectPrivateRealtime, isUuid, subscribeRealtime } from '@/lib/supabase/realtime'
import { cn } from '@/lib/utils'
import type { ChatWithDetails, Message } from '@/lib/types'

interface Props {
  chats: ChatWithDetails[]
  currentUserId: string
}

export default function ChatList({ chats: initial, currentUserId }: Props) {
  const [chats, setChats] = useState<ChatWithDetails[]>(initial)
  const [mounted, setMounted] = useState(false)
  const router = useRouter()
  const pathname = usePathname()

  // Avoid hydration mismatch — relative timestamps differ between SSR and client
  useEffect(() => setMounted(true), [])

  // ── Real-time: listen for new messages across all my chats ────────────────
  useEffect(() => {
    const supabase = createClient()
    const topic = `chat-list-messages:${currentUserId}`
    return connectPrivateRealtime(supabase, currentUserId, [topic], (open, isActive) => {
      const channel = open(topic)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages',
          },
          (payload) => {
            const msg = payload.new as Message
            if (!isActive() || !isUuid(msg.chat_id) || !isUuid(msg.id) ||
                typeof msg.content !== 'string' || typeof msg.created_at !== 'string') return

            setChats((prev) =>
              prev
                .map((c) => {
                  if (c.id !== msg.chat_id || c.last_message?.id === msg.id) return c
                  return {
                    ...c,
                    last_message: msg,
                    unread_count:
                      msg.sender_id !== currentUserId
                        ? c.unread_count + 1
                        : c.unread_count,
                  }
                })
                .sort((a, b) => {
                  const aT = a.last_message?.created_at ?? a.created_at
                  const bT = b.last_message?.created_at ?? b.created_at
                  return new Date(bT).getTime() - new Date(aT).getTime()
                })
            )
          }
        )
      subscribeRealtime(channel)
    })
  }, [currentUserId])

  // Sync with server-passed prop when it changes (e.g., new chat accepted)
  useEffect(() => {
    setChats(initial)
  }, [initial])

  if (chats.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <MessageSquare className="h-8 w-8 text-muted-foreground/30" />
        <p className="text-xs text-muted-foreground">
          No chats yet.
          <br />
          Accept a friend request to start chatting!
        </p>
      </div>
    )
  }

  return (
    <ScrollArea className="flex-1">
      <ul className="flex flex-col gap-0.5 px-1 py-1">
        {chats.map((chat) => {
          const isActive = pathname === `/chat/${chat.id}`
          const other = chat.other_user
          const initials = (other.full_name ?? other.username)
            .split(' ')
            .map((w) => w[0])
            .join('')
            .toUpperCase()
            .slice(0, 2)

          const lastMsgTime = mounted && chat.last_message?.created_at
            ? formatDistanceToNowStrict(new Date(chat.last_message.created_at), {
                addSuffix: false,
              })
            : null

          return (
            <li key={chat.id}>
              <button
                id={`chat-${chat.id}`}
                onClick={() => router.push(`/chat/${chat.id}`)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                  isActive
                    ? 'bg-primary text-primary-foreground'
                    : 'hover:bg-sidebar-accent'
                )}
              >
                {/* Avatar */}
                <div className="relative shrink-0">
                  <Avatar className="h-10 w-10">
                    <AvatarImage src={other.avatar_url ?? undefined} />
                    <AvatarFallback
                      className={cn(
                        'text-sm font-semibold',
                        isActive ? 'bg-primary-foreground/20 text-primary-foreground' : ''
                      )}
                    >
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                </div>

                {/* Content */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-1">
                    <span
                      className={cn(
                        'truncate text-sm font-semibold',
                        isActive ? 'text-primary-foreground' : 'text-foreground'
                      )}
                    >
                      {other.full_name ?? `@${other.username}`}
                    </span>
                    {lastMsgTime && (
                      <span
                        className={cn(
                          'shrink-0 text-[10px]',
                          isActive
                            ? 'text-primary-foreground/70'
                            : 'text-muted-foreground'
                        )}
                      >
                        {lastMsgTime}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <p
                      className={cn(
                        'truncate text-xs',
                        isActive
                          ? 'text-primary-foreground/70'
                          : 'text-muted-foreground'
                      )}
                    >
                      {chat.last_message?.content ?? 'No messages yet'}
                    </p>
                    {chat.unread_count > 0 && !isActive && (
                      <Badge className="h-4 min-w-4 shrink-0 rounded-full px-1 text-[10px] leading-none">
                        {chat.unread_count > 99 ? '99+' : chat.unread_count}
                      </Badge>
                    )}
                  </div>
                </div>
              </button>
            </li>
          )
        })}
      </ul>
    </ScrollArea>
  )
}
