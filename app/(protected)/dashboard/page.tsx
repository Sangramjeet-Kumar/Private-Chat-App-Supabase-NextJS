/**
 * app/(protected)/dashboard/page.tsx
 * The DashboardShell (sidebar) is now in the layout.
 * This page just renders the empty-state content area.
 */
import type { Metadata } from 'next'
import { MessageSquareText } from 'lucide-react'

export const metadata: Metadata = {
  title: 'Dashboard — PrivyChat',
}

export default function DashboardPage() {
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
