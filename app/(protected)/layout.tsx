/**
 * app/(protected)/layout.tsx
 *
 * Protected layout — mounts DashboardShell ONCE so the sidebar
 * persists across navigation between /dashboard and /chat/[id].
 * Realtime subscriptions in the shell remain alive during navigation.
 */

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getDashboardData } from '@/lib/queries'
import DashboardShell from '@/components/DashboardShell'
import { MessageOutboxProvider } from '@/components/MessageOutboxProvider'
import type { Profile } from '@/lib/types'

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()

  // 1. Auth check
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) redirect('/login')

  // 2. Profile check
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, username, full_name, avatar_url, updated_at')
    .eq('id', user.id)
    .maybeSingle<Profile>()

  if (!profile) redirect('/setup')

  // 3. Sidebar data (cached by Next.js layout caching between navigations)
  const { friendRequests, chats } = await getDashboardData(user.id)

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground antialiased">
      <MessageOutboxProvider key={profile.id} userId={profile.id}>
        <DashboardShell
          profile={profile}
          initialFriendRequests={friendRequests}
          initialChats={chats}
        >
          {children}
        </DashboardShell>
      </MessageOutboxProvider>
    </div>
  )
}

