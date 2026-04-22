'use client'
/**
 * app/setup/SetupForm.tsx
 *
 * Client component — the visual onboarding form.
 * Uses React 19's useActionState (replaces the old useFormState) to
 * wire up the createProfile Server Action with optimistic error handling.
 */

import { useActionState } from 'react'
import { createProfile } from '@/app/actions/profile'
import type { ActionResult, Profile } from '@/lib/types'

interface SetupFormProps {
  /** Prefilled hint derived from the user's email address */
  emailHint: string
}

export default function SetupForm({ emailHint }: SetupFormProps) {
  const [state, formAction, isPending] = useActionState<
    ActionResult<Profile> | null,
    FormData
  >(createProfile, null)

  return (
    <div className="w-full max-w-md">
      {/* ── Header ── */}
      <div className="mb-10 text-center">
        <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-3xl">
          💬
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          Welcome to PrivyChat
        </h1>
        <p className="mt-2 text-muted-foreground">
          Choose a username so friends can find you.
        </p>
      </div>

      {/* ── Form ── */}
      <form action={formAction} className="flex flex-col gap-5">
        {/* Username */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="setup-username"
            className="text-sm font-medium text-foreground"
          >
            Username <span className="text-destructive">*</span>
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
              @
            </span>
            <input
              id="setup-username"
              name="username"
              type="text"
              autoComplete="username"
              placeholder="your_handle"
              minLength={3}
              maxLength={20}
              pattern="[a-z0-9_]+"
              required
              disabled={isPending}
              className="
                w-full rounded-lg border border-input bg-background py-2.5 pl-8 pr-3
                text-sm text-foreground placeholder:text-muted-foreground
                focus:outline-none focus:ring-2 focus:ring-ring
                disabled:cursor-not-allowed disabled:opacity-50
              "
            />
          </div>
          <p className="text-xs text-muted-foreground">
            3–20 chars · lowercase letters, numbers &amp; underscores only
          </p>
        </div>

        {/* Display name (optional) */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="setup-fullname"
            className="text-sm font-medium text-foreground"
          >
            Display name{' '}
            <span className="text-muted-foreground font-normal">(optional)</span>
          </label>
          <input
            id="setup-fullname"
            name="full_name"
            type="text"
            autoComplete="name"
            placeholder={emailHint || 'Your full name'}
            maxLength={64}
            disabled={isPending}
            className="
              w-full rounded-lg border border-input bg-background px-3 py-2.5
              text-sm text-foreground placeholder:text-muted-foreground
              focus:outline-none focus:ring-2 focus:ring-ring
              disabled:cursor-not-allowed disabled:opacity-50
            "
          />
        </div>

        {/* Error message */}
        {state && !state.success && (
          <p
            role="alert"
            className="rounded-lg bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
          >
            {state.error}
          </p>
        )}

        {/* Submit */}
        <button
          type="submit"
          disabled={isPending}
          className="
            mt-1 flex items-center justify-center gap-2 rounded-lg
            bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground
            transition-opacity hover:opacity-90
            disabled:cursor-not-allowed disabled:opacity-60
          "
        >
          {isPending ? (
            <>
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground" />
              Creating profile…
            </>
          ) : (
            'Continue to PrivyChat →'
          )}
        </button>
      </form>
    </div>
  )
}
