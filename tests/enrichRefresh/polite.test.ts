import { expect, spyOn, test } from 'bun:test'
import { politeFetch } from '../../src/libs/images/polite.js'

test('a 429 waits what Retry-After asks, a long wait gives up', async () => {
  const answers = [
    new Response('', { status: 429, headers: { 'retry-after': '2' } }),
    new Response('ok'),
    new Response('', { status: 429, headers: { 'retry-after': '3600' } }),
  ]
  const spy = spyOn(globalThis, 'fetch').mockImplementation(
    (async () => answers.shift()!) as unknown as typeof fetch
  )
  const waits: number[] = []
  const wait = async (ms: number) => void waits.push(ms)
  expect((await politeFetch('https://x.test', undefined, wait)).status).toBe(
    200
  )
  expect((await politeFetch('https://x.test', undefined, wait)).status).toBe(
    429
  )
  expect(waits).toEqual([2_000])
  spy.mockRestore()
})

test('every attempt has its own timeout', async () => {
  const signals: (AbortSignal | null | undefined)[] = []
  const spy = spyOn(globalThis, 'fetch').mockImplementation((async (
    _url: string,
    init?: RequestInit
  ) => {
    signals.push(init?.signal)
    return new Response('', {
      status: signals.length < 2 ? 429 : 200,
      headers: { 'retry-after': '1' },
    })
  }) as unknown as typeof fetch)
  await politeFetch('https://x.test', undefined, async () => {}, 1_000)
  spy.mockRestore()
  expect(signals).toHaveLength(2)
  expect(signals[0]).toBeInstanceOf(AbortSignal)
  expect(signals[1]).not.toBe(signals[0])
})
