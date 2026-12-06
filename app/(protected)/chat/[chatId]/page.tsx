/**
 * app/(protected)/chat/[chatId]/page.tsx
 *
 * Server component — loads the initial message history + verifies
 * the current user is a participant, then renders ChatWindow.
 * The sidebar is provided by the (protected) layout's DashboardShell.
 */

import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { getChatMessages } from '@/lib/queries'
import ChatWindow from '@/components/ChatWindow'
import type { Profile } from '@/lib/types'

// Metadata is dynamic based on the other user's name
export async function generateMetadata({
  params,
}: {
  params: Promise<{ chatId: string }>
}): Promise<Metadata> {
  return {
    title: 'Chat — PrivyChat',
  }
}

export default async function ChatPage({
  params,
}: {
  params: Promise<{ chatId: string }>
}) {
  const { chatId } = await params

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // Fetch current user's profile
  const { data: currentProfile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .single<Profile>()

  if (!currentProfile) redirect('/setup')

  // Fetch messages + other user + access check
  const { messages, otherUser, authorized } = await getChatMessages(chatId, user.id)

  if (!authorized || !otherUser) notFound()

  return (
    <ChatWindow
      key={chatId}
      chatId={chatId}
      currentUser={currentProfile}
      otherUser={otherUser}
      initialMessages={messages}
    />
  )
}
