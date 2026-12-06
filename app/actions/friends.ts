'use server'
/**
 * app/actions/friends.ts
 * Server Actions for the database-backed friend request lifecycle.
 */

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import type { ActionResult } from '@/lib/types'

function friendRequestError(code: string | undefined, fallback: string): string {
  switch (code) {
    case 'PC001':
    case '23505':
      return 'A friend request is already pending between you.'
    case 'PC002':
      return 'You already have a conversation with this user.'
    case 'PC003':
      return 'This request has already been processed. Refresh to see its latest status.'
    case 'PC004':
      return 'Both users need a profile before sending a friend request.'
    case '42501':
      return 'You do not have permission to do that.'
    default:
      return fallback
  }
}

// ─── Send a friend request by username ────────────────────────────────────────

export async function sendFriendRequestAction(
  _prev: ActionResult | null,
  formData: FormData
): Promise<ActionResult<void>> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated.' }

  const input = formData.get('username')
  const username = typeof input === 'string' ? input.trim().toLowerCase() : ''
  if (!username) return { success: false, error: 'Enter a username.' }

  // Find target profile (any authenticated user can read profiles now)
  const { data: target, error: profileErr } = await supabase
    .from('profiles')
    .select('id')
    .eq('username', username)
    .maybeSingle()

  if (profileErr) return { success: false, error: 'Could not look up that username. Please try again.' }
  if (!target) return { success: false, error: `No user @${username} found.` }
  if (target.id === user.id) return { success: false, error: "You can't add yourself." }

  const { error } = await supabase
    .rpc('send_friend_request', { p_receiver_id: target.id })

  if (error) {
    return { success: false, error: friendRequestError(error.code, 'Could not send the request. Please try again.') }
  }

  revalidatePath('/dashboard')
  return { success: true, data: undefined }
}

// ─── Accept a friend request (via SECURITY DEFINER RPC) ──────────────────────

export async function acceptFriendRequest(
  requestId: string
): Promise<ActionResult<string>> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated.' }

  // Call the atomic SECURITY DEFINER function — handles RLS internally
  const { data: chatId, error } = await supabase
    .rpc('accept_friend_request', { p_request_id: requestId })

  if (error || typeof chatId !== 'string') {
    return { success: false, error: friendRequestError(error?.code, 'Could not accept the request. Please try again.') }
  }

  revalidatePath('/dashboard')
  return { success: true, data: chatId }
}

// ─── Reject a friend request ──────────────────────────────────────────────────

export async function rejectFriendRequest(
  requestId: string
): Promise<ActionResult<void>> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated.' }

  const { error } = await supabase
    .rpc('reject_friend_request', { p_request_id: requestId })

  if (error) {
    return { success: false, error: friendRequestError(error.code, 'Could not decline the request. Please try again.') }
  }

  revalidatePath('/dashboard')
  return { success: true, data: undefined }
}
