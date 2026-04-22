'use client'
/**
 * components/DashboardShell.tsx
 *
 * Layout shell — desktop sidebar + mobile CSS drawer (NO Portal/Sheet).
 * The Sheet component was crashing on mobile Chrome because Radix Dialog
 * Portals can fail on certain mobile webviews. Replaced with a plain
 * CSS transform-based drawer that's 100% reliable.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Menu, MessageSquareText, Bell, LogOut, X } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { createClient } from '@/lib/supabase/client'
import { signOut } from '@/app/actions/auth'
import AddFriendForm from '@/components/AddFriendForm'
import FriendRequestList from '@/components/FriendRequestList'
import ChatList from '@/components/ChatList'
import type { ChatWithDetails, FriendRequestWithProfile, Profile } from '@/lib/types'

interface Props {
  profile: Profile
  initialFriendRequests: FriendRequestWithProfile[]
  initialChats: ChatWithDetails[]
  children?: React.ReactNode
}

export default function DashboardShell({
  profile,
  initialFriendRequests,
  initialChats,
  children,
}: Props) {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [friendRequests, setFriendRequests] =
    useState<FriendRequestWithProfile[]>(initialFriendRequests)
  const [chats, setChats] = useState<ChatWithDetails[]>(initialChats)
  const pathname = usePathname()
  const isInChat = pathname.startsWith('/chat/')
  const drawerRef = useRef<HTMLDivElement>(null)

  const avatarInitials = (profile.full_name ?? profile.username)
    .split(' ')
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)

  const handleRequestRemoved = useCallback((requestId: string) => {
    setFriendRequests((prev) => prev.filter((r) => r.id !== requestId))
  }, [])

  // Close drawer when navigating (e.g. clicking a chat)
  useEffect(() => {
    setDrawerOpen(false)
  }, [pathname])

  // Close drawer on Escape key
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    if (drawerOpen) {
      document.addEventListener('keydown', handler)
      // Prevent body scroll when drawer is open
      document.body.style.overflow = 'hidden'
    }
    return () => {
      document.removeEventListener('keydown', handler)
      document.body.style.overflow = ''
    }
  }, [drawerOpen])

  // ── Realtime subscriptions ──────────────────────────────────────────────
  useEffect(() => {
    const supabase = createClient()

    const frChannel = supabase
      .channel('shell-friend-requests')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'friend_requests',
          filter: `receiver_id=eq.${profile.id}`,
        },
        async (payload) => {
          const newReq = payload.new as FriendRequestWithProfile
          if (newReq.status !== 'pending') return
          const { data: sender } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', newReq.sender_id)
            .single<Profile>()

          if (sender) {
            setFriendRequests((prev) => {
              if (prev.some((r) => r.id === newReq.id)) return prev
              return [{ ...newReq, sender, receiver: profile }, ...prev]
            })
          }
        }
      )
      .subscribe()

    const frUpdateChannel = supabase
      .channel('shell-fr-updates')
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'friend_requests',
          filter: `receiver_id=eq.${profile.id}`,
        },
        (payload) => {
          const updated = payload.new as { id: string; status: string }
          if (updated.status !== 'pending') {
            setFriendRequests((prev) => prev.filter((r) => r.id !== updated.id))
          }
        }
      )
      .subscribe()

    const chatChannel = supabase
      .channel('shell-new-chats')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_participants',
          filter: `user_id=eq.${profile.id}`,
        },
        async (payload) => {
          const { chat_id } = payload.new as { chat_id: string; user_id: string }

          const { data: otherRows } = await supabase
            .from('chat_participants')
            .select('user_id')
            .eq('chat_id', chat_id)
            .neq('user_id', profile.id)

          const otherId = otherRows?.[0]?.user_id
          if (!otherId) return

          const { data: otherProfile } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', otherId)
            .single<Profile>()

          const { data: chatMeta } = await supabase
            .from('chats')
            .select('id, created_at')
            .eq('id', chat_id)
            .single()

          if (otherProfile && chatMeta) {
            setChats((prev) => {
              if (prev.find((c) => c.id === chat_id)) return prev
              return [
                {
                  ...chatMeta,
                  other_user: otherProfile,
                  last_message: null,
                  unread_count: 0,
                },
                ...prev,
              ]
            })
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(frChannel)
      supabase.removeChannel(frUpdateChannel)
      supabase.removeChannel(chatChannel)
    }
  }, [profile.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Sidebar content (rendered once, shared) ─────────────────────────────
  const sidebarInner = (
    <div className="flex h-full flex-col overflow-hidden">
      {/* User info + logout */}
      <div className="flex items-center gap-3 px-4 py-4">
        <Avatar className="h-10 w-10 ring-2 ring-primary/20">
          <AvatarImage src={profile.avatar_url ?? undefined} />
          <AvatarFallback className="bg-primary/10 text-primary font-bold">
            {avatarInitials}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {profile.full_name ?? `@${profile.username}`}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            @{profile.username}
          </p>
        </div>
        <form action={signOut}>
          <Button
            id="logout-btn"
            type="submit"
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
            aria-label="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </form>
      </div>

      <Separator />

      {/* Add Friend */}
      <div className="px-4 py-3">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
          Find friends
        </p>
        <AddFriendForm />
      </div>

      <Separator />

      {/* Incoming Requests */}
      <div className="px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
            Requests
          </p>
          {friendRequests.length > 0 && (
            <Badge
              variant="secondary"
              className="h-4 min-w-4 rounded-full px-1 text-[10px] leading-none"
            >
              {friendRequests.length}
            </Badge>
          )}
        </div>
        <FriendRequestList
          requests={friendRequests}
          onRequestHandled={handleRequestRemoved}
        />
      </div>

      <Separator />

      {/* Chats */}
      <div className="flex min-h-0 flex-1 flex-col px-2 py-3 overflow-hidden">
        <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
          Chats
        </p>
        <ScrollArea className="flex-1">
          <ChatList chats={chats} currentUserId={profile.id} />
        </ScrollArea>
      </div>
    </div>
  )

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* ── Desktop sidebar (always visible on md+) ──────────────────────── */}
      <aside className="hidden w-72 shrink-0 border-r border-sidebar-border bg-sidebar md:block">
        {sidebarInner}
      </aside>

      {/* ── Mobile drawer (CSS transform, NO Portal) ─────────────────────── */}
      {/* Overlay */}
      <div
        className={`
          fixed inset-0 z-40 bg-black/50 transition-opacity duration-200 md:hidden
          ${drawerOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}
        `}
        onClick={() => setDrawerOpen(false)}
        aria-hidden="true"
      />
      {/* Drawer panel */}
      <div
        ref={drawerRef}
        className={`
          fixed inset-y-0 left-0 z-50 w-72 bg-sidebar border-r border-sidebar-border
          transform transition-transform duration-200 ease-out md:hidden
          ${drawerOpen ? 'translate-x-0' : '-translate-x-full'}
        `}
        role="dialog"
        aria-modal="true"
        aria-label="Navigation menu"
      >
        {/* Close button */}
        <Button
          id="drawer-close-btn"
          variant="ghost"
          size="icon"
          onClick={() => setDrawerOpen(false)}
          className="absolute top-3 right-3 z-10 h-7 w-7 text-muted-foreground"
          aria-label="Close menu"
        >
          <X className="h-4 w-4" />
        </Button>
        {sidebarInner}
      </div>

      {/* ── Main content area ────────────────────────────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar — hidden when inside a chat */}
        {!isInChat && (
          <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4 md:hidden">
            <Button
              id="sidebar-open-btn"
              variant="ghost"
              size="icon"
              onClick={() => setDrawerOpen(true)}
              className="shrink-0"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <div className="flex items-center gap-2">
              <MessageSquareText className="h-5 w-5 text-primary" />
              <span className="font-bold tracking-tight">PrivyChat</span>
            </div>
            {friendRequests.length > 0 && (
              <Bell className="ml-auto h-5 w-5 text-primary animate-pulse" />
            )}
          </header>
        )}

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {children ?? <EmptyState />}
        </main>
      </div>
    </div>
  )
}

function EmptyState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/10">
        <MessageSquareText className="h-9 w-9 text-primary" />
      </div>
      <div>
        <h2 className="text-xl font-bold">Select a conversation</h2>
        <p className="mt-1 max-w-xs text-sm text-muted-foreground">
          Pick a chat from the sidebar, or add a friend to get started.
        </p>
      </div>
    </div>
  )
}
