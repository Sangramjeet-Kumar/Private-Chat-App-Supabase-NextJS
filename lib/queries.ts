/**
 * lib/queries.ts
 * Server-side data fetching helpers (always runs with a server Supabase client).
 * Call these only from Server Components or Server Actions.
 */

import { createClient } from '@/lib/supabase/server'
import type { ChatWithDetails, FriendRequestWithProfile, Message, Profile } from '@/lib/types'

// ─── Dashboard data ────────────────────────────────────────────────────────────

export async function getDashboardData(userId: string): Promise<{
  friendRequests: FriendRequestWithProfile[]
  chats: ChatWithDetails[]
}> {
  const supabase = await createClient()

  // 1. Incoming pending friend requests
  const { data: rawRequests } = await supabase
    .from('friend_requests')
    .select('*')
    .eq('receiver_id', userId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })

  // 2. Fetch sender profiles
  const senderIds = (rawRequests ?? []).map((r) => r.sender_id)
  const { data: senderProfiles } = senderIds.length
    ? await supabase.from('profiles').select('*').in('id', senderIds)
    : { data: [] as Profile[] }

  const senderMap = new Map((senderProfiles ?? []).map((p) => [p.id, p]))
  const emptyProfile = (id: string): Profile => ({
    id,
    username: 'unknown',
    full_name: null,
    avatar_url: null,
    updated_at: null,
  })

  const friendRequests: FriendRequestWithProfile[] = (rawRequests ?? []).map((r) => ({
    ...r,
    sender: senderMap.get(r.sender_id) ?? emptyProfile(r.sender_id),
    receiver: emptyProfile(userId),
  }))

  // 3. My chat IDs
  const { data: myParticipations } = await supabase
    .from('chat_participants')
    .select('chat_id')
    .eq('user_id', userId)

  const chatIds = (myParticipations ?? []).map((p) => p.chat_id)
  if (!chatIds.length) return { friendRequests, chats: [] }

  // 4. Other participants
  const { data: otherParticipants } = await supabase
    .from('chat_participants')
    .select('chat_id, user_id')
    .in('chat_id', chatIds)
    .neq('user_id', userId)

  const otherUserIds = [...new Set((otherParticipants ?? []).map((p) => p.user_id))]

  // 5. Other participant profiles
  const { data: otherProfiles } = otherUserIds.length
    ? await supabase.from('profiles').select('*').in('id', otherUserIds)
    : { data: [] as Profile[] }

  const otherProfileMap = new Map((otherProfiles ?? []).map((p) => [p.id, p]))

  // 6. Chat metadata
  const { data: chatData } = await supabase
    .from('chats')
    .select('id, created_at')
    .in('id', chatIds)

  // 7. Latest message per chat (batch query, group client-side)
  const { data: allMessages } = await supabase
    .from('messages')
    .select('*')
    .in('chat_id', chatIds)
    .order('created_at', { ascending: false })
    .limit(chatIds.length * 10)

  const lastMsgMap = new Map<string, Message>()
  for (const msg of allMessages ?? []) {
    if (!lastMsgMap.has(msg.chat_id)) lastMsgMap.set(msg.chat_id, msg as Message)
  }

  // 8. Unread counts
  const { data: unreadRows } = await supabase
    .from('messages')
    .select('chat_id')
    .in('chat_id', chatIds)
    .neq('sender_id', userId)
    .is('seen_at', null)

  const unreadMap = new Map<string, number>()
  for (const row of unreadRows ?? []) {
    unreadMap.set(row.chat_id, (unreadMap.get(row.chat_id) ?? 0) + 1)
  }

  // 9. Build chat_id → other_user_id map
  const otherUserMap = new Map<string, string>()
  for (const p of otherParticipants ?? []) {
    otherUserMap.set(p.chat_id, p.user_id)
  }

  // 10. Assemble
  const chats: ChatWithDetails[] = (chatData ?? [])
    .map((chat) => {
      const otherUserId = otherUserMap.get(chat.id)
      const otherUser = otherUserId ? otherProfileMap.get(otherUserId) : null
      if (!otherUser) return null
      return {
        ...chat,
        other_user: otherUser,
        last_message: lastMsgMap.get(chat.id) ?? null,
        unread_count: unreadMap.get(chat.id) ?? 0,
      } satisfies ChatWithDetails
    })
    .filter(Boolean)
    .sort((a, b) => {
      const aT = a!.last_message?.created_at ?? a!.created_at
      const bT = b!.last_message?.created_at ?? b!.created_at
      return new Date(bT).getTime() - new Date(aT).getTime()
    }) as ChatWithDetails[]

  return { friendRequests, chats }
}

// ─── Chat messages ─────────────────────────────────────────────────────────────

export async function getChatMessages(
  chatId: string,
  userId: string
): Promise<{
  messages: import('@/lib/types').MessageWithSender[]
  otherUser: Profile | null
  authorized: boolean
}> {
  const supabase = await createClient()

  // Verify user is a participant
  const { data: myRow } = await supabase
    .from('chat_participants')
    .select('user_id')
    .eq('chat_id', chatId)
    .eq('user_id', userId)
    .maybeSingle()

  if (!myRow) return { messages: [], otherUser: null, authorized: false }

  // Other participant
  const { data: otherRow } = await supabase
    .from('chat_participants')
    .select('user_id')
    .eq('chat_id', chatId)
    .neq('user_id', userId)
    .maybeSingle()

  let otherUser: Profile | null = null
  if (otherRow) {
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', otherRow.user_id)
      .single<Profile>()
    otherUser = data
  }

  // Last 80 messages ascending (oldest → newest for display)
  const { data: rawMsgs } = await supabase
    .from('messages')
    .select('*')
    .eq('chat_id', chatId)
    .order('created_at', { ascending: true })
    .limit(80)

  const senderIds = [...new Set((rawMsgs ?? []).map((m) => m.sender_id))]
  const { data: senderProfiles } = senderIds.length
    ? await supabase.from('profiles').select('*').in('id', senderIds)
    : { data: [] as Profile[] }

  const pMap = new Map((senderProfiles ?? []).map((p) => [p.id, p]))
  const fallback = (id: string): Profile => ({
    id,
    username: 'unknown',
    full_name: null,
    avatar_url: null,
    updated_at: null,
  })

  const messages: import('@/lib/types').MessageWithSender[] = (rawMsgs ?? []).map(
    (m) => ({ ...m, sender: pMap.get(m.sender_id) ?? fallback(m.sender_id) })
  )

  return { messages, otherUser, authorized: true }
}

