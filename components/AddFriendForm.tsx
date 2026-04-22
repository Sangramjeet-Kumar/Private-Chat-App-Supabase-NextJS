'use client'
/**
 * components/AddFriendForm.tsx
 * Form to send a friend request by username.
 * Uses React 19 useActionState + the sendFriendRequestAction Server Action.
 */

import { useActionState, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { UserPlus, Loader2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { sendFriendRequestAction } from '@/app/actions/friends'
import type { ActionResult } from '@/lib/types'

export default function AddFriendForm() {
  const [state, formAction, isPending] = useActionState<ActionResult | null, FormData>(
    sendFriendRequestAction,
    null
  )
  const formRef = useRef<HTMLFormElement>(null)

  // Show toast + reset form on success
  useEffect(() => {
    if (!state) return
    if (state.success) {
      toast.success('Friend request sent!')
      formRef.current?.reset()
    } else {
      toast.error(state.error)
    }
  }, [state])

  return (
    <form ref={formRef} action={formAction} className="flex gap-2">
      <Input
        id="add-friend-username"
        name="username"
        placeholder="username"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        disabled={isPending}
        className="h-9 flex-1 bg-sidebar-accent/30 border-sidebar-border text-sm transition-all focus:bg-sidebar-accent/60 focus:ring-primary/30"
      />
      <Button
        id="add-friend-submit"
        type="submit"
        size="sm"
        disabled={isPending}
        className="h-9 shrink-0 transition-all hover:scale-105 active:scale-95 bg-primary/90 hover:bg-primary shadow-sm hover:shadow-primary/20"
        aria-label="Send friend request"
      >
        {isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <UserPlus className="h-4 w-4" />
        )}
      </Button>
    </form>
  )
}
