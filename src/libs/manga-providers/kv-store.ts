/**
 * Tiny key/value port shared by the MangaDex feed cache, limiter and circuit
 * breaker. The default is in-process; `kv-store-redis.ts` swaps in Dragonfly
 * so several scraper instances share one budget.
 */
export interface KeyValueStore {
  get(key: string): Promise<string | undefined>
  set(key: string, value: string, ttlSeconds: number): Promise<void>
  /** Increments a counter; the TTL starts when the key is created. */
  increment(key: string, ttlSeconds: number): Promise<number>
}

interface Entry {
  value: string
  expiresAt: number
}

export const createMemoryStore = (
  now: () => number = () => Date.now()
): KeyValueStore => {
  const entries = new Map<string, Entry>()
  const live = (key: string): Entry | undefined => {
    const entry = entries.get(key)
    if (entry !== undefined && entry.expiresAt <= now()) {
      entries.delete(key)
      return undefined
    }
    return entry
  }
  return {
    async get(key) {
      return live(key)?.value
    },
    async set(key, value, ttlSeconds) {
      entries.set(key, { value, expiresAt: now() + ttlSeconds * 1000 })
    },
    async increment(key, ttlSeconds) {
      const current = live(key)
      const next = Number(current?.value ?? 0) + 1
      entries.set(key, {
        value: String(next),
        expiresAt: current?.expiresAt ?? now() + ttlSeconds * 1000,
      })
      return next
    },
  }
}

/** Uses `primary`; any failure falls back to `fallback` so Redis never blocks. */
export const withFallback = (
  primary: KeyValueStore,
  fallback: KeyValueStore,
  onError: (error: unknown) => void = () => undefined
): KeyValueStore => {
  const run = async <T>(
    call: (store: KeyValueStore) => Promise<T>
  ): Promise<T> => {
    try {
      return await call(primary)
    } catch (error) {
      onError(error)
      return call(fallback)
    }
  }
  return {
    get: (key) => run((store) => store.get(key)),
    set: (key, value, ttl) => run((store) => store.set(key, value, ttl)),
    increment: (key, ttl) => run((store) => store.increment(key, ttl)),
  }
}
