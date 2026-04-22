'use client'
/**
 * app/login/LoginForm.tsx
 *
 * Client component for the auth form.
 * Handles both sign-in and sign-up with toggling UI.
 * Uses Supabase browser client directly for auth operations.
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { MessageSquareText, Loader2, Eye, EyeOff } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

type Mode = 'signin' | 'signup'

export default function LoginForm() {
  const router = useRouter()
  const supabase = createClient()

  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccessMessage(null)

    if (!email.trim() || !password.trim()) {
      setError('Please enter your email and password.')
      return
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.')
      return
    }

    setIsLoading(true)

    try {
      if (mode === 'signin') {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        })
        if (signInError) {
          setError(signInError.message)
          return
        }
        // Redirect — let protected layout handle profile check
        router.push('/dashboard')
        router.refresh()
      } else {
        const { error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            // After email confirmation the user lands back here
            emailRedirectTo: `${window.location.origin}/dashboard`,
          },
        })
        if (signUpError) {
          setError(signUpError.message)
          return
        }
        setSuccessMessage(
          'Account created! Check your email to confirm, then sign in.'
        )
        setMode('signin')
      }
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="w-full max-w-sm">
      {/* Brand */}
      <div className="mb-8 flex flex-col items-center gap-3 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/20 to-primary/5 shadow-inner">
          <MessageSquareText className="h-7 w-7 text-primary" />
        </div>
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent pb-1">
            PrivyChat
          </h1>
          <p className="text-sm text-muted-foreground">
            {mode === 'signin' ? 'Sign in to your account' : 'Create a new account'}
          </p>
        </div>
      </div>

      {/* Success banner */}
      {successMessage && (
        <div className="mb-4 rounded-lg bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400 border border-emerald-500/20">
          {successMessage}
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {/* Email */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="auth-email" className="text-sm font-medium text-foreground">
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            required
            disabled={isLoading}
            className="
              w-full rounded-lg border border-input bg-muted/30 px-3 py-2.5
              text-sm text-foreground placeholder:text-muted-foreground
              transition-all duration-200
              focus:outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/20
              disabled:cursor-not-allowed disabled:opacity-50
            "
          />
        </div>

        {/* Password */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="auth-password" className="text-sm font-medium text-foreground">
            Password
          </label>
          <div className="relative">
            <input
              id="auth-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              minLength={6}
              disabled={isLoading}
              className="
                w-full rounded-lg border border-input bg-muted/30 px-3 py-2.5 pr-10
                text-sm text-foreground placeholder:text-muted-foreground
                transition-all duration-200
                focus:outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/20
                disabled:cursor-not-allowed disabled:opacity-50
              "
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              tabIndex={-1}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Error */}
        {error && (
          <p role="alert" className="rounded-lg bg-destructive/10 px-4 py-2.5 text-sm text-destructive border border-destructive/20">
            {error}
          </p>
        )}

        {/* Submit */}
        <button
          id="auth-submit"
          type="submit"
          disabled={isLoading}
          className="
            mt-2 flex items-center justify-center gap-2 rounded-lg
            bg-gradient-to-r from-primary to-primary/80 px-4 py-2.5 text-sm font-semibold text-primary-foreground
            shadow-md shadow-primary/20 transition-all duration-200 hover:scale-[1.02] hover:shadow-primary/30
            disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:scale-100
          "
        >
          {isLoading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {mode === 'signin' ? 'Signing in…' : 'Creating account…'}
            </>
          ) : mode === 'signin' ? (
            'Sign in'
          ) : (
            'Create account'
          )}
        </button>
      </form>

      {/* Toggle mode */}
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {mode === 'signin' ? (
          <>
            No account?{' '}
            <button
              id="auth-toggle-signup"
              onClick={() => { setMode('signup'); setError(null) }}
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              Sign up free
            </button>
          </>
        ) : (
          <>
            Already have an account?{' '}
            <button
              id="auth-toggle-signin"
              onClick={() => { setMode('signin'); setError(null) }}
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              Sign in
            </button>
          </>
        )}
      </p>
    </div>
  )
}
