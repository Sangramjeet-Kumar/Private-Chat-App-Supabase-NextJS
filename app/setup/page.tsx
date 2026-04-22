/**
 * app/setup/page.tsx
 *
 * Profile onboarding page.
 * Shown when the user is authenticated but has no profile row yet.
 * The user picks a username (+ optional display name) and submits.
 * On success, the Server Action creates the profile and redirects to /dashboard.
 *
 * This page is intentionally OUTSIDE the (protected) route group so
 * we can render it without the profile check causing a redirect loop.
 */

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import SetupForm from './SetupForm'

export default async function SetupPage() {
  const supabase = await createClient()

  // Guard: not logged in → back to login
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  // Guard: already has a profile → skip onboarding
  const { data: profile } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', user.id)
    .maybeSingle()

  if (profile) {
    redirect('/dashboard')
  }

  // Prefill with email name portion for display name hint
  const emailHint = user.email?.split('@')[0] ?? ''

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4">
      <SetupForm emailHint={emailHint} />
    </main>
  )
}
