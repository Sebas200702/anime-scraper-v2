import { RedisClient } from 'bun'
import {
  type KeyValueStore,
  createMemoryStore,
  withFallback,
} from './kv-store.js'
import { errorMessage, logProvider } from './run-provider.js'

/** Dragonfly/Redis-backed store (Bun's built-in client, lazy connection). */
export const createRedisStore = (client: RedisClient): KeyValueStore => ({
  async get(key) {
    return (await client.get(key)) ?? undefined
  },
  async set(key, value, ttlSeconds) {
    await client.set(key, value, 'EX', ttlSeconds)
  },
  async increment(key, ttlSeconds) {
    const next = await client.incr(key)
    if (next === 1) await client.expire(key, ttlSeconds)
    return next
  },
})

/**
 * Store used in production: Dragonfly when `REDIS_URL` is set (falling back
 * to memory on any Redis error), otherwise in-process.
 */
export const createDefaultStore = (
  env: Record<string, string | undefined> = process.env
): KeyValueStore => {
  const url = env.REDIS_URL?.trim()
  const memory = createMemoryStore()
  if (!url) return memory
  return withFallback(createRedisStore(new RedisClient(url)), memory, (error) =>
    logProvider('warn', 'kv_store_failed', { error: errorMessage(error) })
  )
}
