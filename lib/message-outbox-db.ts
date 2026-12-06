import type { OutgoingMessage } from './supabase/send-message'

export type OutboxEntry = OutgoingMessage & {
  created_at: string
  attempts: number
  nextAttemptAt: number
  lastAttemptAt?: number
  failure?: string
}

const storeName = 'messages'
let connection: Promise<IDBDatabase> | undefined

function openDatabase(): Promise<IDBDatabase> {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('privychat-outbox', 1)
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore(storeName, { keyPath: ['sender_id', 'id'] })
      store.createIndex('sender', 'sender_id')
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      db.onversionchange = () => {
        db.close()
        connection = undefined
      }
      resolve(db)
    }
  }).catch((error) => {
    connection = undefined
    throw error
  })
  return connection
}

async function transact<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, setResult: (result: T) => void) => void,
): Promise<T> {
  const db = await openDatabase()
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(storeName, mode)
    let result: T
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(transaction.error ?? new Error('Outbox transaction aborted.'))
    run(transaction.objectStore(storeName), (value) => { result = value })
  })
}

export function loadOutbox(userId: string) {
  return transact<OutboxEntry[]>('readonly', (store, setResult) => {
    const request = store.index('sender').getAll(userId)
    request.onsuccess = () => setResult(request.result)
  })
}

export function addOutboxEntry(entry: OutboxEntry) {
  return transact<void>('readwrite', (store) => { store.add(entry) })
}

// A late failure in another tab cannot restore an already confirmed entry.
export function changeOutboxEntry(
  userId: string,
  id: string,
  change: (entry: OutboxEntry) => OutboxEntry | null | undefined,
) {
  return transact<boolean>('readwrite', (store, setResult) => {
    const request = store.get([userId, id])
    request.onsuccess = () => {
      const entry = request.result as OutboxEntry | undefined
      const updated = entry && change(entry)
      if (updated === null) store.delete([userId, id])
      else if (updated) store.put(updated)
      setResult(updated !== undefined)
    }
  })
}
