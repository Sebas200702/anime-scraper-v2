import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import { parseRefreshArgs } from '../../src/libs/enrich-refresh/args.js'
import { askInPasses } from '../../src/libs/enrich-refresh/steps/authorPasses.js'
import {
  type Profile,
  createProfiles,
} from '../../src/libs/images/authors/profile.js'

/** Item `n` answers with a picture on its `n`th request; 0 never does. */
const backlog = (turns: number[]) => {
  let clock = 0
  const asked: number[] = turns.map(() => 0)
  let flying = 0
  let most = 0
  const ask = async (handle: string): Promise<Profile> => {
    most = Math.max(most, ++flying)
    await Promise.resolve()
    flying--
    const i = Number(handle)
    return ++asked[i]! === turns[i]
      ? { kind: 'picture', url: handle }
      : { kind: 'miss' }
  }
  const settled: string[] = []
  const passes: [number, number, number][] = []
  return {
    asked,
    passes,
    settled,
    most: () => most,
    run: (options: { drain?: boolean; parallel?: number }) =>
      askInPasses(
        turns.map((_, i) => ({ handle: String(i) })),
        ask,
        {
          now: () => clock,
          wait: async (ms) => void (clock += ms),
          onPass: (...p) => passes.push(p),
          ...options,
        },
        async (_, profile) => void settled.push(profile!.kind)
      ),
  }
}

describe('passes over a backlog', () => {
  test('three by default', async () => {
    const b = backlog([2, 4, 0])
    await b.run({})
    expect(b.asked).toEqual([2, 3, 3])
    expect(b.settled.sort()).toEqual(['miss', 'miss', 'picture'])
  })

  test('draining goes on until a pass finds under 2% new', async () => {
    const b = backlog([2, 3, 4, 5, 0])
    await b.run({ drain: true })
    expect(b.passes).toEqual([
      [1, 5, 0],
      [2, 5, 1],
      [3, 4, 1],
      [4, 3, 1],
      [5, 2, 1],
      [6, 1, 0],
    ])
    expect(b.settled.filter((k) => k === 'picture')).toHaveLength(4)
    expect(b.settled).toHaveLength(5)
  })

  test('asks several at once when told to', async () => {
    const b = backlog([1, 1, 1, 1, 1, 1])
    await b.run({ parallel: 3 })
    expect(b.most()).toBe(3)
    expect(b.settled).toHaveLength(6)
  })
})

describe('request rate', () => {
  const spy = spyOn(globalThis, 'fetch')
  afterEach(() => spy.mockReset())
  afterAll(() => spy.mockRestore())

  const client = (rate: number) => {
    let clock = 0
    const waits: number[] = []
    const profiles = createProfiles({
      rate,
      now: () => clock,
      wait: async (ms) => {
        waits.push(ms)
        clock += ms
      },
    })
    return { profiles, waits }
  }

  test('paces at the rate asked, also with requests in flight', async () => {
    spy.mockImplementation((async () => new Response(null)) as never)
    const { profiles, waits } = client(8)
    await Promise.all([profiles.probe('a'), profiles.probe('b')])
    expect(waits).toEqual([125])
  })

  test('a 429 is waited out and drops to the default rate', async () => {
    spy.mockImplementationOnce(
      (async () =>
        new Response(null, {
          status: 429,
          headers: { 'retry-after': '30' },
        })) as never
    )
    spy.mockImplementation((async () => new Response(null)) as never)
    const { profiles, waits } = client(8)
    expect(await profiles.probe('a')).toBe('ok')
    expect(waits).toEqual([30_000])
    await profiles.probe('b')
    await profiles.probe('c')
    expect(waits).toEqual([30_000, 500])
  })
})

describe('one-off options', () => {
  test('rate, cap and draining are read; the rate is at most 8', () => {
    expect(
      parseRefreshArgs(['--rate', '8', '--daily-cap', '99999', '--drain'])
    ).toMatchObject({ rate: 8, dailyCap: 99999, drain: true })
    expect(() => parseRefreshArgs(['--rate', '9'])).toThrow('Invalid --rate')
  })
})
