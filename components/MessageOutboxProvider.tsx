'use client'

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { createMessageOutbox } from '@/lib/message-outbox'
import { createClient } from '@/lib/supabase/client'

const OutboxContext = createContext<ReturnType<typeof createMessageOutbox> | null>(null)

export function MessageOutboxProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  const [outbox] = useState(() => createMessageOutbox(createClient(), userId))
  useEffect(() => outbox.start(), [outbox])
  return <OutboxContext value={outbox}>{children}</OutboxContext>
}

export function useMessageOutbox() {
  const outbox = useContext(OutboxContext)
  if (!outbox) throw new Error('Message outbox requires a signed-in layout.')
  return outbox
}

export function useOutboxSnapshot() {
  const outbox = useMessageOutbox()
  return useSyncExternalStore(outbox.subscribe, outbox.getSnapshot, outbox.getServerSnapshot)
}
