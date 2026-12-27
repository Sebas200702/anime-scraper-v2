import { describe, expect, test } from 'bun:test'
import { contaminatedEpisodes } from '../../src/libs/images/foreignArtworkCleanup/episodes.js'
import { decideId } from '../../src/libs/images/foreignArtworkCleanup/ids.js'
import { selectRows } from '../../src/libs/images/foreignArtworkCleanup/select.js'

const entry = (verdict: string, mediaIds: number[], malId = 1) => ({
  malId,
  verdict,
  mediaIds,
})
const row = (id: number, src: string, animeId = 1) => ({
  id,
  animeId,
  mediaType: 'poster',
  source: 'tvdb',
  src,
})

describe('selectRows', () => {
  const rows = new Map(
    [row(1, 'a'), row(2, 'b'), row(3, 'c'), row(4, 'd'), row(5, 'a', 2)].map(
      (r) => [r.id, r]
    )
  )
  test('takes foreign rows only', () => {
    const out = selectRows(
      [
        entry('foreign', [1]),
        entry('review', [2]),
        entry('franchise', [3]),
        entry('match', [4]),
      ],
      rows
    )
    expect(out.rows.map((r) => r.id)).toEqual([1])
  })
  test('keeps a URL the same anime has under a legitimate owner', () => {
    const shared = new Map(rows).set(6, { ...row(6, 'a'), mediaType: 'banner' })
    const out = selectRows(
      [entry('foreign', [1, 3]), entry('match', [6])],
      shared
    )
    expect(out.rows.map((r) => r.id)).toEqual([3])
    expect(out.shared).toBe(1)
  })
  test('counts ids that no longer exist', () => {
    expect(selectRows([entry('foreign', [99])], rows).missing).toBe(1)
  })
})

describe('decideId', () => {
  const base = { otherKindFits: false, replacement: null }
  test('keeps the number when the other kind is the anime', () => {
    expect(decideId({ ...base, otherKindFits: true })).toEqual({
      action: 'keep',
    })
  })
  const replacement = {
    id: 197,
    kind: 'movie' as const,
    referenced: true,
    fits: true,
  }
  test('replaces when reference and owner check agree', () => {
    expect(decideId({ ...base, replacement })).toEqual({
      action: 'replace',
      id: 197,
      kind: 'movie',
    })
  })
  test('nulls with a single signal or no replacement', () => {
    for (const part of [{ referenced: false }, { fits: false }])
      expect(
        decideId({ ...base, replacement: { ...replacement, ...part } })
      ).toEqual({ action: 'null' })
    expect(decideId(base)).toEqual({ action: 'null' })
  })
})

describe('contaminatedEpisodes', () => {
  const image = 'https://artworks.thetvdb.com/banners/v4/episode/9/s/a.jpg'
  const series = [
    {
      id: 7,
      episodes: [
        { number: 1, name: "The Devil's Trap", aired: '2024-01-01', image },
      ],
    },
  ]
  const thumb = (src: string) => ({
    mediaType: 'thumbnail',
    source: 'tvdb',
    src,
  })
  test('finds foreign thumbnails, titles and dates', () => {
    const out = contaminatedEpisodes(
      3,
      [
        {
          number: 1,
          title: "The Devil's Trap",
          aired: '2024-01-01',
          thumbs: [thumb(image), thumb('https://x/banners/series/8/1.jpg')],
        },
        { number: 2, title: 'Episode 02', aired: null, thumbs: [] },
      ],
      series
    )
    expect(out.thumbs).toEqual([{ animeId: 3, number: 1, ...thumb(image) }])
    expect(out.titles).toEqual([
      { animeId: 3, number: 1, title: "The Devil's Trap" },
    ])
    expect(out.dates).toEqual([{ animeId: 3, number: 1, date: '2024-01-01' }])
  })
})
