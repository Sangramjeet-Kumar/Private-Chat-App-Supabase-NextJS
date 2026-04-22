/**
 * app/layout.tsx
 * Root layout — applies to every route.
 * Sets global fonts, dark mode class, SEO metadata, PWA manifest,
 * and mounts the sonner <Toaster> for app-wide toast notifications.
 */

import type { Metadata, Viewport } from 'next'
import { Geist } from 'next/font/google'
import { Toaster } from '@/components/ui/sonner'
import './globals.css'

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
})

// ── SEO + PWA metadata ────────────────────────────────────────────────────────

export const metadata: Metadata = {
  title: {
    default: 'PrivyChat — Private Realtime Chat',
    template: '%s — PrivyChat',
  },
  description:
    'A private 1:1 realtime chat app. Add friends by username and chat securely.',
  applicationName: 'PrivyChat',
  keywords: ['chat', 'private', 'realtime', 'messaging', 'friends'],
  authors: [{ name: 'PrivyChat' }],
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'PrivyChat',
  },
  formatDetection: { telephone: false },
  openGraph: {
    type: 'website',
    title: 'PrivyChat — Private Realtime Chat',
    description: 'Private 1:1 realtime messaging. Add friends by username.',
    siteName: 'PrivyChat',
  },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0a0a0a' },
  ],
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  // Prevent iOS auto-zoom on input focus
  userScalable: false,
}

// ── Root layout ───────────────────────────────────────────────────────────────

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      // "dark" class enables Tailwind dark-mode utilities globally.
      // To make it user-toggleable, replace with next-themes ThemeProvider.
      className={`${geistSans.variable} dark h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="h-full bg-background text-foreground">
        {children}
        <Toaster richColors position="top-right" />
      </body>
    </html>
  )
}
