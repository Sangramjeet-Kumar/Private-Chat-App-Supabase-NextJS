import type {
  RealtimeChannel,
  RealtimeChannelOptions,
  REALTIME_SUBSCRIBE_STATES,
} from '@supabase/supabase-js'
import type { createClient } from './client'

type Client = ReturnType<typeof createClient>
type OpenChannel = (topic: string, config?: RealtimeChannelOptions['config']) => RealtimeChannel

export const emojiOptions = ['❤️', '👍', '😂', '😮', '👎'] as const

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
}

export function subscribeRealtime(
  channel: RealtimeChannel,
  onStatus?: (status: REALTIME_SUBSCRIBE_STATES) => void,
) {
  return channel.subscribe((status) => {
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      console.warn('A Realtime subscription is temporarily unavailable.', status)
    }
    onStatus?.(status)
  })
}

// The SDK reuses channels by topic. Wait for this scope's earlier leaves
// before opening the same topics again, including during React remounts.
const closingChannels = new WeakMap<Client, Map<string, Promise<void>>>()

export function connectPrivateRealtime(
  client: Client,
  userId: string,
  topics: string[],
  connect: (open: OpenChannel, isActive: () => boolean) => void,
) {
  let active = true
  const opened: { topic: string; channel: RealtimeChannel }[] = []
  const closing = closingChannels.get(client) ?? new Map<string, Promise<void>>()
  closingChannels.set(client, closing)

  function close() {
    active = false
    for (const { topic, channel } of opened.splice(0)) {
      const removal = client.removeChannel(channel)
        .then((result) => {
          if (result !== 'ok') channel.teardown()
        })
        .catch(() => {
          channel.teardown()
          console.warn('Could not remove a Realtime subscription cleanly.')
        })
        .finally(() => {
          if (closing.get(topic) === removal) closing.delete(topic)
        })
      closing.set(topic, removal)
    }
  }

  // The Supabase client forwards sign-in and token refresh events to Realtime.
  // Close immediately if this component no longer owns the active identity.
  const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || (session && session.user.id !== userId)) close()
  })

  void Promise.all(topics.map((topic) => closing.get(topic))).then(() => {
    if (!active) return
    connect((topic, config) => {
      const channel = client.channel(topic, { config: { ...config, private: true } })
      opened.push({ topic, channel })
      return channel
    }, () => active)
  }).catch(() => {
    close()
    console.warn('Could not initialize Realtime subscriptions.')
  })

  return () => {
    subscription.unsubscribe()
    close()
  }
}
