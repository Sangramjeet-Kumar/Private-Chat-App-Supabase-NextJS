/**
 * components/TypingIndicator.tsx
 * Three animated dots shown when the other user is typing.
 */
export function TypingIndicator() {
  return (
    <div className="flex items-center gap-2 px-4 py-1">
      <div className="flex items-center gap-1">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-2 w-2 rounded-full bg-muted-foreground/60 animate-bounce"
            style={{ animationDelay: `${i * 0.18}s`, animationDuration: '0.9s' }}
          />
        ))}
      </div>
      <span className="text-xs text-muted-foreground italic">typing…</span>
    </div>
  )
}
