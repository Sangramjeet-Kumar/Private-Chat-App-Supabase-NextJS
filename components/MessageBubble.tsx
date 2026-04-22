'use client'
/**
 * components/MessageBubble.tsx
 * A single message bubble with timestamp, read receipt, and emoji reactions.
 *
 * Reactions are ephemeral (synced via Supabase Broadcast, not persisted).
 * To persist them, add a `message_reactions` table to the DB schema.
 */

import { useState } from 'react'
import { formatDistanceToNowStrict } from 'date-fns'
import { Check, CheckCheck } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { cn } from '@/lib/utils'
import type { MessageWithSender, Profile } from '@/lib/types'

const EMOJI_OPTIONS = ['❤️', '👍', '😂', '😮', '👎'] as const

interface Props {
  message: MessageWithSender
  isOwn: boolean
  /** Show avatar only for the first in a group of same-sender messages */
  showAvatar: boolean
  otherUser: Profile
  /** emoji → Set of userIds who reacted */
  reactions: Map<string, Set<string>>
  currentUserId: string
  onReaction: (messageId: string, emoji: string) => void
}

export function MessageBubble({
  message,
  isOwn,
  showAvatar,
  otherUser,
  reactions,
  currentUserId,
  onReaction,
}: Props) {
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)

  const time = formatDistanceToNowStrict(new Date(message.created_at), {
    addSuffix: false,
  })

  const initials = (otherUser.full_name ?? otherUser.username)
    .split(' ')
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)

  // Flatten reactions into display format: [{emoji, count, iMine}]
  const reactionList = Array.from(reactions.entries())
    .map(([emoji, users]) => ({
      emoji,
      count: users.size,
      iMine: users.has(currentUserId),
    }))
    .filter((r) => r.count > 0)

  return (
    <div
      className={cn(
        'group flex items-end gap-2',
        isOwn ? 'flex-row-reverse' : 'flex-row'
      )}
    >
      {/* Avatar (other user only) */}
      <div className="w-8 shrink-0">
        {!isOwn && showAvatar && (
          <Avatar className="h-8 w-8">
            <AvatarImage src={otherUser.avatar_url ?? undefined} />
            <AvatarFallback className="text-xs">{initials}</AvatarFallback>
          </Avatar>
        )}
      </div>

      {/* Bubble + reactions wrapper */}
      <div
        className={cn(
          'flex max-w-[75%] flex-col gap-1',
          isOwn ? 'items-end' : 'items-start'
        )}
      >
        {/* Emoji picker (visible on hover or tap) */}
        <div
          className={cn(
            'flex gap-1 rounded-full border border-border bg-popover px-2 py-1 shadow-sm',
            'opacity-0 transition-opacity group-hover:opacity-100',
            'mb-0.5'
          )}
          role="toolbar"
          aria-label="Reactions"
        >
          {EMOJI_OPTIONS.map((emoji) => (
            <button
              key={emoji}
              onClick={() => {
                onReaction(message.id, emoji)
                setShowEmojiPicker(false)
              }}
              className="text-base transition-transform hover:scale-125 active:scale-90"
              aria-label={`React with ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>

        {/* Bubble */}
        <div
          className={cn(
            'relative rounded-2xl px-3.5 py-2 text-sm leading-relaxed shadow-sm',
            isOwn
              ? 'rounded-br-sm bg-primary text-primary-foreground'
              : 'rounded-bl-sm bg-muted text-foreground'
          )}
        >
          {message.content}
        </div>

        {/* Reactions row */}
        {reactionList.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {reactionList.map(({ emoji, count, iMine }) => (
              <button
                key={emoji}
                onClick={() => onReaction(message.id, emoji)}
                className={cn(
                  'flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-xs transition-colors',
                  iMine
                    ? 'border-primary/50 bg-primary/10 text-primary'
                    : 'border-border bg-muted/60 text-muted-foreground hover:bg-muted'
                )}
              >
                {emoji} {count > 1 && <span>{count}</span>}
              </button>
            ))}
          </div>
        )}

        {/* Time + read receipt */}
        <div
          className={cn(
            'flex items-center gap-1 text-[10px] text-muted-foreground',
            isOwn ? 'flex-row-reverse' : ''
          )}
        >
          <span>{time}</span>
          {isOwn && (
            <span title={message.seen_at ? 'Seen' : 'Delivered'}>
              {message.seen_at ? (
                <CheckCheck className="h-3 w-3 text-primary" />
              ) : (
                <Check className="h-3 w-3" />
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
