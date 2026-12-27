import { describe, expect, test } from 'bun:test'
import { createAppleGet } from '../src/libs/music/apple/http.js'

const answer = (status: number, retryAfter?: string) => ({
  status,
  text: status === 200 ? '{"results":[]}' : 'slow down',
  headers: { get: () => retryAfter ?? null },
})

const setup = (statuses: ReturnType<typeof answer>[]) => {
  const waits: number[] = []
  const agents: (string | undefined)[] = []
  let now = 0
  const get = createAppleGet({
    http: async (_url, options) => {
      agents.push(options?.headers?.['user-agent'])
      return statuses.shift() ?? answer(200)
    },
    sleep: async (ms) => {
      waits.push(ms)
      now += ms
    },
    now: () => now,
  })
  return { get, waits, agents }
}

describe('apple http', () => {
  test('spaces requests to stay under 20 a minute', async () => {
    const { get, waits } = setup([])
    await get('https://itunes.apple.com/lookup?id=1')
    await get('https://itunes.apple.com/lookup?id=2')
    expect(waits).toEqual([3_100])
  })

  test('waits what Retry-After asks on 429', async () => {
    const { get, waits, agents } = setup([answer(429, '30')])
    expect(await get('https://itunes.apple.com/lookup?id=1')).toEqual({
      results: [],
    })
    expect(waits).toEqual([30_000])
    expect(agents.every((a) => a && !a.includes('Mozilla'))).toBe(true)
  })

  test('gives up after repeated refusals', async () => {
    const { get } = setup(Array.from({ length: 9 }, () => answer(429)))
    await expect(get('https://itunes.apple.com/lookup?id=1')).rejects.toThrow(
      '429'
    )
  })
})
