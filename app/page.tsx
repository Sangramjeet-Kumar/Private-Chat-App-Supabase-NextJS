/**
 * app/page.tsx
 * Root route — immediately redirects to /login.
 * The middleware and protected layout handle subsequent auth routing.
 */
import { redirect } from 'next/navigation'

export default function RootPage() {
  redirect('/login')
}
