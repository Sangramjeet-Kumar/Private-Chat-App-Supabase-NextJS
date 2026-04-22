/**
 * components/PresenceIndicator.tsx
 * A small colored dot showing online / offline status.
 */
import { cn } from '@/lib/utils'

interface Props {
  isOnline: boolean
  className?: string
}

export function PresenceIndicator({ isOnline, className }: Props) {
  return (
    <span
      aria-label={isOnline ? 'Online' : 'Offline'}
      className={cn(
        'inline-block h-2.5 w-2.5 rounded-full border-2 border-background transition-colors',
        isOnline ? 'bg-emerald-500' : 'bg-muted-foreground/40',
        className
      )}
    />
  )
}
