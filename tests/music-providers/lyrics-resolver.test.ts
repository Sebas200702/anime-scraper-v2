import { describe, expect, test } from 'bun:test'
import { MusicLyricsResolver } from '../../src/libs/music-providers/lyrics-resolver.js'
import type {
  LyricsCandidate,
  MusicLyricsProvider,
} from '../../src/libs/music-providers/lyrics-types.js'
import type { MusicLookupResult } from '../../src/libs/music-providers/registry.js'
import { lookup } from './fixtures.js'

const cand = (
  source: string,
  extra: Partial<LyricsCandidate> = {}
): LyricsCandidate => ({
  source,
  matchScore: 0.9,
  ...extra,
})
const prov = (
  id: string,
  run: () => Promise<LyricsCandidate | null>
): MusicLyricsProvider & { calls: number } => {
  const p = {
    id,
    calls: 0,
    resolveLyrics: async () => {
      p.calls++
      return run()
    },
  }
  return p
}
const store = (result: MusicLookupResult) => ({
  loadLookup: async () => result,
})
const found = store({ status: 'found', lookup: lookup() })
const LRC = '[00:01.00]hello\n[00:02.00]world'

describe('MusicLyricsResolver', () => {
  test('null when the music row is missing', async () => {
    const r = new MusicLyricsResolver([], [], store({ status: 'missing' }))
    expect(await r.resolve(1)).toBeNull()
  })

  test('unresolvable row -> lyrics null', async () => {
    const r = new MusicLyricsResolver([], [], store({ status: 'unresolvable' }))
    expect(await r.resolve(1)).toEqual({ lyrics: null })
  })

  test('primary sources run in parallel: slow synced beats fast plain', async () => {
    const order: string[] = []
    const fast = prov('fast', async () => {
      order.push('fast')
      return cand('fast', { plain: 'plain text', matchScore: 1 })
    })
    const slow = prov('slow', async () => {
      await new Promise((r) => setTimeout(r, 30))
      order.push('slow')
      return cand('slow', { synced: LRC, matchScore: 0.8 })
    })
    const r = new MusicLyricsResolver([fast, slow], [], found)
    const out = await r.resolve(7)
    expect(order).toEqual(['fast', 'slow'])
    expect(out?.lyrics).toMatchObject({
      source: 'slow',
      synced: true,
      lrc: LRC,
      matchScore: 0.8,
    })
  })

  test('NetEase translation is kept even when LRCLIB wins the synced text', async () => {
    const netease = prov('netease', async () =>
      cand('netease', { plain: 'p', translation: 'T', matchScore: 0.7 })
    )
    const lrclib = prov('lrclib', async () => cand('lrclib', { synced: LRC }))
    const r = new MusicLyricsResolver([netease, lrclib], [], found)
    expect((await r.resolve(7))?.lyrics).toMatchObject({
      source: 'lrclib',
      synced: true,
      translation: 'T',
    })
  })

  test('plain only: not synced, plain returned with source and score', async () => {
    const a = prov('a', async () =>
      cand('a', { plain: 'words', matchScore: 0.75 })
    )
    const r = new MusicLyricsResolver([a], [], found)
    const out = await r.resolve(7)
    expect(out?.lyrics).toEqual({
      source: 'a',
      synced: false,
      plain: 'words',
      matchScore: 0.75,
    })
  })

  test('fallback runs only when every primary is empty or failing', async () => {
    const fallback = prov('utanet', async () => cand('utanet', { plain: 'jp' }))
    const bad = prov('bad', async () => {
      throw new Error('boom')
    })
    const none = prov('none', async () => null)
    const out = await new MusicLyricsResolver(
      [bad, none],
      [fallback],
      found
    ).resolve(7)
    expect(out?.lyrics).toMatchObject({
      source: 'utanet',
      synced: false,
      plain: 'jp',
    })

    const good = prov('good', async () => cand('good', { plain: 'x' }))
    const skipped = prov('utanet', async () => cand('utanet', { plain: 'jp' }))
    await new MusicLyricsResolver([good], [skipped], found).resolve(7)
    expect(skipped.calls).toBe(0)
  })

  test('nothing anywhere -> lyrics null', async () => {
    const r = new MusicLyricsResolver([prov('a', async () => null)], [], found)
    expect(await r.resolve(7)).toEqual({ lyrics: null })
  })
})
