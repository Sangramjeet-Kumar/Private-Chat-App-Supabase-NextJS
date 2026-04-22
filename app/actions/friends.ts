'use server'
/**
 * app/actions/friends.ts
 * Server Actions for the friend request system.
 *
 * acceptFriendRequest now calls the SECURITY DEFINER RPC function
 * `accept_friend_request(request_id)` which handles the entire accept flow
 * atomically in one SQL transaction, bypassing RLS safely.
 */

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import type { ActionResult } from '@/lib/types'

// ─── Send a friend request by username ────────────────────────────────────────

export async function sendFriendRequestAction(
  _prev: ActionResult | null,
  formData: FormData
): Promise<ActionResult<void>> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated.' }

  const username = (formData.get('username') as string | null)?.trim().toLowerCase()
  if (!username) return { success: false, error: 'Enter a username.' }

  // Find target profile (any authenticated user can read profiles now)
  const { data: target, error: profileErr } = await supabase
    .from('profiles')
    .select('id')
    .eq('username', username)
    .maybeSingle()

  if (profileErr) return { success: false, error: profileErr.message }
  if (!target) return { success: false, error: `No user @${username} found.` }
  if (target.id === user.id) return { success: false, error: "You can't add yourself." }

  // Check for existing request (either direction)
  const { data: existing } = await supabase
    .from('friend_requests')
    .select('id, status')
    .or(
      `and(sender_id.eq.${user.id},receiver_id.eq.${target.id}),` +
      `and(sender_id.eq.${target.id},receiver_id.eq.${user.id})`
    )
    .maybeSingle()

  if (existing?.status === 'pending')  return { success: false, error: 'Request already sent.' }
  if (existing?.status === 'accepted') return { success: false, error: 'Already friends!' }

  const { error } = await supabase
    .from('friend_requests')
    .insert({ sender_id: user.id, receiver_id: target.id })

  if (error) return { success: false, error: error.message }

  revalidatePath('/dashboard')
  return { success: true, data: undefined }
}

// ─── Accept a friend request (via SECURITY DEFINER RPC) ──────────────────────

export async function acceptFriendRequest(
  requestId: string,
  _senderId: string   // kept for API compatibility with FriendRequestList.tsx
): Promise<ActionResult<string>> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated.' }

  // Call the atomic SECURITY DEFINER function — handles RLS internally
  const { data: chatId, error } = await supabase
    .rpc('accept_friend_request', { p_request_id: requestId })

  if (error) return { success: false, error: error.message }

  revalidatePath('/dashboard')
  return { success: true, data: chatId as string }
}

// ─── Reject a friend request ──────────────────────────────────────────────────

export async function rejectFriendRequest(
  requestId: string
): Promise<ActionResult<void>> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Not authenticated.' }

  const { error } = await supabase
    .from('friend_requests')
    .update({ status: 'rejected' })
    .eq('id', requestId)
    .eq('receiver_id', user.id)

  if (error) return { success: false, error: error.message }

  revalidatePath('/dashboard')
  return { success: true, data: undefined }
}
