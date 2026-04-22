'use client'
/**
 * components/FriendRequestList.tsx
 *
 * Shows incoming friend requests with Accept / Reject buttons.
 * DOES NOT own its own copy of requests — all state mutations are
 * propagated to the parent via onRequestHandled callback.
 * This ensures the parent (DashboardShell) stays in sync.
 */

import { useState } from 'react'
import { toast } from 'sonner'
import { Check, X, Users, Loader2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { acceptFriendRequest, rejectFriendRequest } from '@/app/actions/friends'
import type { FriendRequestWithProfile } from '@/lib/types'

interface Props {
  requests: FriendRequestWithProfile[]
  /** Called after a request is accepted or rejected so parent can remove it */
  onRequestHandled: (requestId: string) => void
}

export default function FriendRequestList({ requests, onRequestHandled }: Props) {
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const router = useRouter()

  const handleAccept = async (req: FriendRequestWithProfile) => {
    setLoadingId(req.id)
    try {
      const result = await acceptFriendRequest(req.id, req.sender_id)
      if (result.success) {
        onRequestHandled(req.id)
        toast.success(`Now chatting with @${req.sender.username}!`)
        router.push(`/chat/${result.data}`)
      } else {
        toast.error(result.error)
      }
    } catch {
      toast.error('Something went wrong.')
    } finally {
      setLoadingId(null)
    }
  }

  const handleReject = async (req: FriendRequestWithProfile) => {
    setLoadingId(req.id)
    try {
      const result = await rejectFriendRequest(req.id)
      if (result.success) {
        onRequestHandled(req.id)
        toast('Request declined.')
      } else {
        toast.error(result.error)
      }
    } catch {
      toast.error('Something went wrong.')
    } finally {
      setLoadingId(null)
    }
  }

  if (requests.length === 0) {
    return (
      <div className="flex flex-col items-center gap-1 py-4 text-center">
        <Users className="h-5 w-5 text-muted-foreground/50" />
        <p className="text-xs text-muted-foreground">No pending requests</p>
      </div>
    )
  }

  return (
    <ul className="flex flex-col gap-1.5">
      {requests.map((req) => {
        const isLoading = loadingId === req.id
        const initials = (req.sender.full_name ?? req.sender.username)
          .split(' ')
          .map((w) => w[0])
          .join('')
          .toUpperCase()
          .slice(0, 2)

        return (
          <li
            key={req.id}
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 bg-sidebar-accent/40"
          >
            <Avatar className="h-8 w-8 shrink-0">
              <AvatarImage src={req.sender.avatar_url ?? undefined} />
              <AvatarFallback className="text-xs">{initials}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium leading-tight">
                {req.sender.full_name ?? `@${req.sender.username}`}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                @{req.sender.username}
              </p>
            </div>

            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : (
              <>
                {/* Accept */}
                <Button
                  id={`accept-${req.id}`}
                  size="icon"
                  variant="ghost"
                  onClick={() => handleAccept(req)}
                  className="h-7 w-7 shrink-0 text-emerald-500 hover:bg-emerald-500/10 hover:text-emerald-400"
                  aria-label="Accept"
                >
                  <Check className="h-4 w-4" />
                </Button>
                {/* Reject */}
                <Button
                  id={`reject-${req.id}`}
                  size="icon"
                  variant="ghost"
                  onClick={() => handleReject(req)}
                  className="h-7 w-7 shrink-0 text-destructive hover:bg-destructive/10"
                  aria-label="Reject"
                >
                  <X className="h-4 w-4" />
                </Button>
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}
