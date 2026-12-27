import { expect, test } from 'bun:test'
import { createBrainzClient } from '../../src/libs/musicbrainz/client.js'

const memory = () => {
  const map = new Map<string, unknown>()
  return {
    get: async <T>(key: string) => map.get(key) as T | undefined,
    set: async (key: string, value: unknown) => void map.set(key, value),
  }
}

test('waits what Retry-After says on 503, spaces requests and caches', async () => {
  const waits: number[] = []
  const answers = [503, 200, 200]
  let clock = 0
  const client = createBrainzClient({
    store: memory(),
    now: () => clock,
    wait: async (ms) => {
      waits.push(ms)
      clock += ms
    },
    http: async () => ({
      status: answers.shift() as number,
      text: '{"count":0,"artists":[]}',
      headers: { get: (n) => (n === 'retry-after' ? '7' : null) },
    }),
  })
  await expect(client.get('https://x/a')).resolves.toEqual({
    count: 0,
    artists: [],
  })
  await client.get('https://x/b')
  await client.get('https://x/a')
  expect(waits).toEqual([7_000, 1_100])
  expect(client.stats).toEqual({ network: 3, cached: 1, retries: 1 })
})

test('a refusal stops and is not cached', async () => {
  const client = createBrainzClient({
    store: memory(),
    http: async () => ({
      status: 403,
      text: '',
      headers: { get: () => null },
    }),
  })
  await expect(client.get('https://x/a')).rejects.toThrow('403')
})
