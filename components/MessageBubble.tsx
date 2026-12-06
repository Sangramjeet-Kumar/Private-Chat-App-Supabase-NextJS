'use client'
/**
 * components/MessageBubble.tsx
 * Single chat message bubble.
 * - Tap on mobile / hover on desktop reveals emoji reaction bar
 * - Reactions sync via Supabase Broadcast (ephemeral)
 * - Read receipts: single check = delivered, double = seen
 */

import { useState } from 'react'
import { formatDistanceToNowStrict } from 'date-fns'
import { Check, CheckCheck } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { emojiOptions } from '@/lib/supabase/realtime'
import { cn } from '@/lib/utils'
import type { MessageWithSender, Profile } from '@/lib/types'

interface Props {
  message: MessageWithSender
  isOwn: boolean
  showAvatar: boolean
  otherUser: Profile
  reactions: Map<string, Set<string>>
  currentUserId: string
  onReaction: (messageId: string, emoji: string) => void
  sendState?: 'sending' | 'queued' | 'failed'
  failure?: string
  onRetry?: () => void
}

export function MessageBubble({
  message,
  isOwn,
  showAvatar,
  otherUser,
  reactions,
  currentUserId,
  onReaction,
  sendState,
  failure,
  onRetry,
}: Props) {
  // Tap-to-show picker (works on both mobile touch and desktop click)
  const [pickerOpen, setPickerOpen] = useState(false)
  const canReact = !sendState

  const time = formatDistanceToNowStrict(new Date(message.created_at), {
    addSuffix: false,
  })

  const initials = (otherUser.full_name ?? otherUser.username)
    .split(' ')
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)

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
        'flex items-end gap-2',
        isOwn ? 'flex-row-reverse' : 'flex-row'
      )}
    >
      {/* Avatar (other user only, first in group) */}
      <div className="w-8 shrink-0">
        {!isOwn && showAvatar && (
          <Avatar className="h-8 w-8">
            <AvatarImage src={otherUser.avatar_url ?? undefined} />
            <AvatarFallback className="text-xs">{initials}</AvatarFallback>
          </Avatar>
        )}
      </div>

      {/* Bubble + meta */}
      <div
        className={cn(
          'flex max-w-[75%] flex-col gap-1',
          isOwn ? 'items-end' : 'items-start'
        )}
      >
        {/* Emoji picker — shown on tap/click, hidden on outside tap */}
        {pickerOpen && canReact && (
          <div
            className={cn(
              'flex gap-1 rounded-full border border-border bg-popover px-2 py-1 shadow-md z-10',
              'animate-in fade-in slide-in-from-bottom-1 duration-150'
            )}
            role="toolbar"
            aria-label="React to message"
          >
            {emojiOptions.map((emoji) => (
              <button
                key={emoji}
                onClick={() => {
                  onReaction(message.id, emoji)
                  setPickerOpen(false)
                }}
                className="text-lg transition-transform active:scale-90 hover:scale-125 touch-manipulation"
                aria-label={`React with ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {/* Bubble — tap toggles picker, long-press also works */}
        <button
          onClick={canReact ? () => setPickerOpen((v) => !v) : undefined}
          onBlur={() => setTimeout(() => setPickerOpen(false), 150)}
          className={cn(
            'relative rounded-2xl px-3.5 py-2 text-sm leading-relaxed shadow-sm text-left',
            'touch-manipulation select-text transition-opacity active:opacity-80',
            isOwn
              ? 'rounded-br-sm bg-gradient-to-br from-primary via-primary to-primary/80 text-primary-foreground shadow-primary/20'
              : 'rounded-bl-sm bg-muted text-foreground'
          )}
        >
          {message.content}
        </button>

        {/* Reactions row */}
        {reactionList.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {reactionList.map(({ emoji, count, iMine }) => (
              <button
                key={emoji}
                onClick={() => onReaction(message.id, emoji)}
                className={cn(
                  'flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-xs transition-colors touch-manipulation',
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
          {sendState === 'sending' && <span role="status">Sending…</span>}
          {sendState === 'queued' && <span role="status">Queued</span>}
          {sendState === 'failed' && <span title={failure}>Failed</span>}
          {onRetry && (
            <button
              type="button"
              className="font-medium text-destructive underline"
              onClick={onRetry}
              aria-label="Retry sending this message"
            >
              Retry
            </button>
          )}
          {isOwn && canReact && (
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
