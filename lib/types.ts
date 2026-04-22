/**
 * lib/types.ts
 * Central TypeScript types for all Supabase database tables.
 * Keep in sync with the schema in README.md / Supabase dashboard.
 */

// ---------------------------------------------------------------------------
// Core database row types
// ---------------------------------------------------------------------------

export interface Profile {
  /** Same UUID as auth.users.id */
  id: string
  username: string
  full_name: string | null
  avatar_url: string | null
  updated_at: string | null
}

export type FriendRequestStatus = 'pending' | 'accepted' | 'rejected'

export interface FriendRequest {
  id: string
  sender_id: string
  receiver_id: string
  status: FriendRequestStatus
  created_at: string
}

export interface Chat {
  id: string
  created_at: string
}

export interface ChatParticipant {
  chat_id: string
  user_id: string
}

export interface Message {
  id: string
  chat_id: string
  sender_id: string
  content: string
  created_at: string
  seen_at: string | null
}

// ---------------------------------------------------------------------------
// Enriched / joined types used in the UI
// ---------------------------------------------------------------------------

/** A friend request row joined with the sender's profile */
export interface FriendRequestWithProfile extends FriendRequest {
  sender: Profile
  receiver: Profile
}

/** A chat enriched with the other participant's profile + last message */
export interface ChatWithDetails extends Chat {
  /** The other person in the 1:1 chat */
  other_user: Profile
  last_message: Message | null
  /** Count of unread messages for the current user */
  unread_count: number
}

/** A message enriched with sender profile info */
export interface MessageWithSender extends Message {
  sender: Profile
}

// ---------------------------------------------------------------------------
// Supabase Realtime payload shapes
// ---------------------------------------------------------------------------

export type RealtimePayload<T> = {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE'
  new: T
  old: Partial<T>
}

// ---------------------------------------------------------------------------
// Server Action return types (for type-safe actions)
// ---------------------------------------------------------------------------

export type ActionResult<T = void> =
  | { success: true; data: T }
  | { success: false; error: string }
