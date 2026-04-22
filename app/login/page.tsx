/**
 * app/login/page.tsx
 *
 * Sign-in / Sign-up page using Supabase Auth.
 * - Email + password sign-in
 * - Email + password sign-up (triggers auto profile creation on first visit to /setup)
 * - After sign-in → redirect to /dashboard (via protected layout)
 * - Shows validation errors inline
 */

import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import LoginForm from './LoginForm'

export const metadata: Metadata = {
  title: 'Sign In',
  description: 'Sign in to your PrivyChat account.',
}

export default async function LoginPage() {
  const supabase = await createClient()

  // Already logged in? Skip to dashboard
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (user) redirect('/dashboard')

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4">
      <LoginForm />
    </main>
  )
}
