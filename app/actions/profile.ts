'use server'
/**
 * app/actions/profile.ts
 * Server Actions for profile management.
 *
 * createProfile  — called from the /setup page after the user picks a username.
 * getOrCreateProfile — utility for future use (e.g. OAuth flows).
 */

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import type { ActionResult, Profile } from '@/lib/types'

// ---------------------------------------------------------------------------
// createProfile
// Inserts a new profile row for the currently authenticated user.
// Called from the /setup page's <form> via Server Action.
// ---------------------------------------------------------------------------

export async function createProfile(
  _prevState: ActionResult<Profile> | null,
  formData: FormData
): Promise<ActionResult<Profile>> {
  const supabase = await createClient()

  // Verify auth
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return { success: false, error: 'Not authenticated. Please log in again.' }
  }

  // Extract + validate fields
  const username = (formData.get('username') as string | null)?.trim()
  const full_name = (formData.get('full_name') as string | null)?.trim() || null

  if (!username) {
    return { success: false, error: 'Username is required.' }
  }

  // Username: lowercase letters, numbers, underscores, 3–20 chars
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    return {
      success: false,
      error:
        'Username must be 3–20 characters: lowercase letters, numbers, or underscores only.',
    }
  }

  // Insert profile (Supabase will enforce the UNIQUE constraint on username)
  const { data, error } = await supabase
    .from('profiles')
    .insert({
      id: user.id,
      username,
      full_name,
    })
    .select()
    .single<Profile>()

  if (error) {
    // Postgres unique violation code = 23505
    if (error.code === '23505') {
      return { success: false, error: 'That username is already taken. Try another.' }
    }
    return { success: false, error: error.message }
  }

  // Invalidate the layout cache so the profile check passes immediately
  revalidatePath('/', 'layout')

  // Redirect to dashboard — outside try/catch so Next.js can handle it
  redirect('/dashboard')
}

// ---------------------------------------------------------------------------
// updateProfile
// Updates an existing profile (username, full_name, avatar_url).
// ---------------------------------------------------------------------------

export async function updateProfile(
  _prevState: ActionResult<Profile> | null,
  formData: FormData
): Promise<ActionResult<Profile>> {
  const supabase = await createClient()

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return { success: false, error: 'Not authenticated.' }
  }

  const full_name = (formData.get('full_name') as string | null)?.trim() || null
  const avatar_url = (formData.get('avatar_url') as string | null)?.trim() || null

  const { data, error } = await supabase
    .from('profiles')
    .update({ full_name, avatar_url, updated_at: new Date().toISOString() })
    .eq('id', user.id)
    .select()
    .single<Profile>()

  if (error) {
    return { success: false, error: error.message }
  }

  revalidatePath('/', 'layout')

  return { success: true, data }
}
