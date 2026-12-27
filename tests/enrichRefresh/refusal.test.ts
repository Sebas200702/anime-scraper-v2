import { describe, expect, test } from 'bun:test'
import { parseRefreshArgs } from '../../src/libs/enrich-refresh/args.js'
import { askInPasses } from '../../src/libs/enrich-refresh/steps/authorPasses.js'
import {
  type Profile,
  createProfiles,
} from '../../src/libs/images/authors/profile.js'

const found = () =>
  new Response(
    JSON.stringify({
      user: {
        avatar_url: 'https://pbs.twimg.com/profile_images/1/a_normal.jpg',
      },
    })
  )
const refusal = (status: number, retryAfter?: string) =>
  new Response(null, {
    status,
    headers: retryAfter ? { 'retry-after': retryAfter } : {},
  })

const client = (replies: (() => Response)[]) => {
  let clock = 0
  let sent = 0
  const waits: number[] = []
  const lines: string[] = []
  const profiles = createProfiles({
    fetch: async () => (replies[sent++] ?? found)(),
    now: () => clock,
    wait: async (ms) => {
      waits.push(ms)
      clock += ms
    },
    log: (line) => lines.push(line),
  })
  return { profiles, waits, lines, sent: () => sent }
}

describe('a refusal of FxEmbed', () => {
  test('429: at least ten minutes, then the same handle at half speed', async () => {
    const c = client([() => refusal(429, '30')])
    expect((await c.profiles.resolve('a')).kind).toBe('picture')
    expect(c.waits).toEqual([600_000])
    expect(c.lines[0]).toContain('HTTP 429, Retry-After: 30')
    await c.profiles.resolve('b')
    await c.profiles.resolve('c')
    expect(c.waits.slice(1)).toEqual([1_000, 1_000])
  })

  test('a longer Retry-After is waited as said', async () => {
    const c = client([() => refusal(429, '900')])
    await c.profiles.resolve('a')
    expect(c.waits).toEqual([900_000])
  })

  test('403 stops for good', async () => {
    const c = client([() => refusal(403)])
    expect(await c.profiles.resolve('a')).toEqual({
      kind: 'blocked',
      status: 403,
    })
    expect((await c.profiles.resolve('b')).kind).toBe('blocked')
    expect(c.sent()).toBe(1)
    expect(c.lines[0]).toContain('HTTP 403, Retry-After: none')
  })

  test('a second refusal stops for good', async () => {
    const c = client([() => refusal(429), found, () => refusal(429)])
    await c.profiles.resolve('a')
    expect(await c.profiles.resolve('b')).toEqual({
      kind: 'blocked',
      status: 429,
    })
    await c.profiles.resolve('c')
    expect(c.sent()).toBe(3)
  })

  test('no retry when the run may not: it stays refused', async () => {
    const c = client([() => refusal(429)])
    expect((await c.profiles.resolve('a', async () => false)).kind).toBe(
      'blocked'
    )
    expect(c.sent()).toBe(1)
  })
})

describe('a set number of passes', () => {
  const run = async (hits: number) => {
    let clock = 0
    const passes: number[] = []
    const times: number[] = []
    let n = 0
    await askInPasses(
      Array.from({ length: 100 }, (_, i) => ({ handle: String(i) })),
      async (): Promise<Profile> => {
        times.push(clock)
        return n++ < hits ? { kind: 'picture', url: 'u' } : { kind: 'miss' }
      },
      {
        now: () => clock,
        wait: async (ms) => void (clock += ms),
        passes: 2,
        minYield: 0.05,
        gapMs: 900_000,
        onPass: (pass) => passes.push(pass),
      },
      async () => {}
    )
    return { passes, times }
  }

  test('5% new or less: that was the last', async () => {
    expect((await run(5)).passes).toEqual([1])
  })

  test('more than 5%: one last pass, after the gap', async () => {
    const { passes, times } = await run(6)
    expect(passes).toEqual([1, 2])
    expect(times[100]).toBeGreaterThanOrEqual(900_000)
  })

  test('the options are read', () => {
    expect(
      parseRefreshArgs(['--passes', '2', '--min-yield', '5', '--gap', '15'])
    ).toMatchObject({ passes: 2, minYield: 5, gap: 15 })
  })
})
