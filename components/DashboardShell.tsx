'use client'
/**
 * components/DashboardShell.tsx
 *
 * Layout shell with a SINGLE sidebar element that serves as:
 *  - Desktop: static w-72 sidebar (always visible)
 *  - Mobile: fixed overlay drawer (slides in/out)
 *
 * The sidebar content is rendered ONCE — no duplicate mounting,
 * no duplicate Supabase subscriptions.
 */

import { useCallback, useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Menu, MessageSquareText, Bell, LogOut, X } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { createClient } from '@/lib/supabase/client'
import { connectPrivateRealtime, isUuid, subscribeRealtime } from '@/lib/supabase/realtime'
import { signOut } from '@/app/actions/auth'
import AddFriendForm from '@/components/AddFriendForm'
import FriendRequestList from '@/components/FriendRequestList'
import ChatList from '@/components/ChatList'
import { useMessageOutbox } from '@/components/MessageOutboxProvider'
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
  const outbox = useMessageOutbox()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [friendRequests, setFriendRequests] =
    useState<FriendRequestWithProfile[]>(initialFriendRequests)
  const [chats, setChats] = useState<ChatWithDetails[]>(initialChats)
  const pathname = usePathname()
  const isInChat = pathname.startsWith('/chat/')

  const avatarInitials = (profile.full_name ?? profile.username)
    .split(' ')
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)

  const handleRequestRemoved = useCallback((requestId: string) => {
    setFriendRequests((prev) => prev.filter((r) => r.id !== requestId))
  }, [])

  // Close drawer on navigation
  useEffect(() => { setDrawerOpen(false) }, [pathname])

  // Lock body scroll + listen for Escape when drawer is open
  useEffect(() => {
    if (!drawerOpen) return
    document.body.style.overflow = 'hidden'
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    document.addEventListener('keydown', handler)
    return () => {
      document.body.style.overflow = ''
      document.removeEventListener('keydown', handler)
    }
  }, [drawerOpen])

  // ── Realtime subscriptions ──────────────────────────────────────────────
  useEffect(() => {
    const supabase = createClient()

    const requestsTopic = `shell-friend-requests:${profile.id}`
    const updatesTopic = `shell-fr-updates:${profile.id}`
    const chatsTopic = `shell-new-chats:${profile.id}`
    return connectPrivateRealtime(supabase, profile.id, [requestsTopic, updatesTopic, chatsTopic], (open, isActive) => {
      const frChannel = open(requestsTopic)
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
            if (!isActive() || newReq.receiver_id !== profile.id || newReq.status !== 'pending' ||
                !isUuid(newReq.id) || !isUuid(newReq.sender_id)) return
            const { data: sender } = await supabase
              .from('profiles')
              .select('*')
              .eq('id', newReq.sender_id)
              .single<Profile>()

            if (isActive() && sender) {
              setFriendRequests((prev) => {
                if (prev.some((r) => r.id === newReq.id)) return prev
                return [{ ...newReq, sender, receiver: profile }, ...prev]
              })
            }
          }
        )
      subscribeRealtime(frChannel)

      const frUpdateChannel = open(updatesTopic)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'friend_requests',
            filter: `receiver_id=eq.${profile.id}`,
          },
          (payload) => {
            const updated = payload.new as { id: string; receiver_id: string; status: string }
            if (isActive() && updated.receiver_id === profile.id && isUuid(updated.id) &&
                (updated.status === 'accepted' || updated.status === 'rejected')) {
              setFriendRequests((prev) => prev.filter((r) => r.id !== updated.id))
            }
          }
        )
      subscribeRealtime(frUpdateChannel)

      const chatChannel = open(chatsTopic)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'chat_participants',
            filter: `user_id=eq.${profile.id}`,
          },
          async (payload) => {
            const { chat_id, user_id } = payload.new as { chat_id: string; user_id: string }
            if (!isActive() || user_id !== profile.id || !isUuid(chat_id)) return

            const { data: otherRows } = await supabase
              .from('chat_participants')
              .select('user_id')
              .eq('chat_id', chat_id)
              .neq('user_id', profile.id)

            const otherId = otherRows?.[0]?.user_id
            if (!isActive() || !isUuid(otherId)) return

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

            if (isActive() && otherProfile && chatMeta) {
              setChats((prev) => {
                if (prev.find((c) => c.id === chat_id)) return prev
                return [
                  { ...chatMeta, other_user: otherProfile, last_message: null, unread_count: 0 },
                  ...prev,
                ]
              })
            }
          }
        )
      subscribeRealtime(chatChannel)
    })
  }, [profile.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="flex h-full w-full overflow-hidden">
      {/*
        SINGLE sidebar element — rendered ONCE.
        Desktop (md+): static in flow, w-72, always visible.
        Mobile (<md): fixed positioned, slides via translate-x.
      */}

      {/* Mobile overlay (only visible when drawer is open) */}
      <div
        className={`
          fixed inset-0 z-40 bg-black/50 transition-opacity duration-200
          md:hidden
          ${drawerOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}
        `}
        onClick={() => setDrawerOpen(false)}
        aria-hidden="true"
      />

      {/* The ONE sidebar */}
      <aside
        className={`
          w-72 shrink-0 border-r border-sidebar-border bg-sidebar
          md:relative md:translate-x-0 md:block
          fixed inset-y-0 left-0 z-50 transform transition-transform duration-200 ease-out
          ${drawerOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
        `}
        role="navigation"
        aria-label="Sidebar"
      >
        <div className="flex h-full flex-col overflow-hidden">
          {/* User info row — gradient header */}
          <div className="flex items-center gap-3 px-4 py-4 bg-gradient-to-br from-primary/15 via-transparent to-transparent">
            <Avatar className="h-10 w-10 ring-2 ring-primary/30 shadow-lg">
              <AvatarImage src={profile.avatar_url ?? undefined} />
              <AvatarFallback className="bg-primary/20 text-primary font-bold">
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
            {/* Mobile: X close button */}
            <Button
              id="drawer-close-btn"
              variant="ghost"
              size="icon"
              onClick={() => setDrawerOpen(false)}
              className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground md:hidden"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" />
            </Button>
            {/* Desktop: logout button */}
            <form action={signOut} onSubmit={outbox.pauseForLogout} className="hidden md:block">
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

          <div className="px-4 py-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
              Find friends
            </p>
            <AddFriendForm />
          </div>

          <Separator />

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

          <div className="flex min-h-0 flex-1 flex-col px-2 py-3 overflow-hidden">
            <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
              Chats
            </p>
            <ScrollArea className="flex-1">
              <ChatList chats={chats} currentUserId={profile.id} />
            </ScrollArea>
          </div>

          {/* Mobile-only: logout at bottom of drawer */}
          <div className="md:hidden border-t border-sidebar-border p-3">
            <form action={signOut} onSubmit={outbox.pauseForLogout}>
              <Button
                type="submit"
                variant="ghost"
                className="w-full justify-start gap-2 text-muted-foreground hover:text-destructive"
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </aside>

      {/* ── Main content ─────────────────────────────────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {!isInChat && (
          <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border/60 bg-gradient-to-r from-background via-background to-primary/5 px-4 md:hidden">
            <Button
              id="sidebar-open-btn"
              variant="ghost"
              size="icon"
              onClick={() => setDrawerOpen(true)}
              className="shrink-0 hover:bg-primary/10"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15">
                <MessageSquareText className="h-4 w-4 text-primary" />
              </div>
              <span className="font-bold tracking-tight bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent">
                PrivyChat
              </span>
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
