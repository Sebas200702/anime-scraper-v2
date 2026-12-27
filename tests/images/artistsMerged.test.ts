import { describe, expect, test } from 'bun:test'
import type { AtArtist } from '../../src/libs/images/artists/animethemes.js'
import { planStaffLinks } from '../../src/libs/images/artists/link.js'
import { matchArtists } from '../../src/libs/images/artists/match.js'
import {
  foldMerged,
  groupWrites,
} from '../../src/libs/images/artists/merged.js'
import type { IdRow } from '../../src/libs/images/artists/plan.js'

const at: AtArtist = {
  id: 7,
  slug: 'aya-hirano',
  names: ['Aya Hirano'],
  animeIds: [1],
  titles: [],
  malPeople: [100],
  anilist: [5],
  anidb: [],
  ann: [],
  image: 'https://x/aya.png',
}
const row = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  name: 'Aya Hirano',
  malId: null as number | null,
  animeIds: [1],
  titles: [] as string[],
  mergedInto: null as number | null,
  ...over,
})
const hidden = (id: number, into: number, over = {}) =>
  row(id, { mergedInto: into, animeIds: [], ...over })
const stored = (artistId: number, over: Partial<IdRow> = {}): IdRow => ({
  artistId,
  animethemesId: null,
  animethemesSlug: null,
  malPersonId: null,
  anilistId: null,
  anidbId: null,
  annId: null,
  ...over,
})
const staff = [
  {
    malId: 100,
    names: ['Aya Hirano'],
    anilistId: null,
    animeIds: [1],
    hasImage: true,
  },
]
const run = (
  rows: ReturnType<typeof row>[],
  ids: IdRow[] = [],
  media: string[] = []
) => {
  const folded = foldMerged(rows, new Map(ids.map((r) => [r.artistId, r])))
  const matches = matchArtists(folded.rows, [at])
  return {
    folded,
    matches,
    writes: groupWrites(folded, matches, [at], new Set(media)),
    plan: planStaffLinks(folded.rows, staff, matches, [at]),
  }
}

describe('merged artists', () => {
  test('a chain resolves to its end, and hidden rows disappear', () => {
    const { rows, broken } = foldMerged(
      [row(1), hidden(2, 1), hidden(3, 2, { name: 'AYA' })],
      new Map()
    )
    expect(rows.map((r) => r.id)).toEqual([1])
    expect(rows[0]?.hidden).toEqual([2, 3])
    expect(rows[0]?.aliases).toEqual(['AYA'])
    expect(broken).toEqual([])
  })
  test('a cycle or a missing target is reported and left out', () => {
    const { rows, broken } = foldMerged(
      [hidden(1, 2), hidden(2, 1), hidden(3, 9)],
      new Map()
    )
    expect(rows).toEqual([])
    expect(broken).toEqual([
      { artistId: 1, reason: 'cycle' },
      { artistId: 2, reason: 'cycle' },
      { artistId: 3, reason: 'missing' },
    ])
  })
  test('rows of one group are one candidate', () => {
    const { plan, writes } = run([row(1), hidden(2, 1), hidden(3, 1)])
    expect(plan.links).toEqual([{ artistId: 1, malId: 100 }])
    expect(writes.ids.map((r) => r.artistId)).toEqual([1])
    expect(writes.images.map((r) => r.entityId)).toEqual([1])
  })
  test('the hidden name is evidence for the kept row', () => {
    const { writes } = run([row(1, { name: 'Hirano A.' }), hidden(2, 1)])
    expect(writes.ids[0]?.artistId).toBe(1)
    expect(writes.images[0]?.entityId).toBe(1)
  })
  test('ids stored on a hidden row are evidence and are carried over', () => {
    const other = { name: 'Hirano A.' }
    const { writes } = run(
      [row(1, other), hidden(2, 1, other)],
      [stored(2, { animethemesId: 7, annId: 44 })]
    )
    expect(writes.ids[0]).toMatchObject({
      artistId: 1,
      animethemesId: 7,
      annId: 44,
    })
    expect(writes.images[0]?.entityId).toBe(1)
  })
  test('a kept row that has a picture gets no other', () => {
    const { writes } = run([row(1), hidden(2, 1)], [], ['1|https://x/old.png'])
    expect(writes.images).toEqual([])
  })
  test('hidden rows that disagree on an id write none of it', () => {
    const { writes } = run(
      [row(1), hidden(2, 1), hidden(3, 1)],
      [stored(2, { annId: 1 }), stored(3, { annId: 2 })]
    )
    expect(writes.ids[0]).toMatchObject({ animethemesId: 7, annId: null })
    expect(writes.conflicts).toEqual([{ artistId: 1, column: 'annId' }])
  })
  test('two AnimeThemes artists in one group write nothing', () => {
    const { writes } = run(
      [row(1), hidden(2, 1), hidden(3, 1)],
      [stored(2, { animethemesId: 7 }), stored(3, { animethemesId: 8 })]
    )
    expect([writes.ids, writes.images]).toEqual([[], []])
    expect(writes.conflicts).toEqual([{ artistId: 1, column: 'animethemesId' }])
  })
  test('a mal_id on a hidden row of the group is not moved', () => {
    const { plan, folded } = run([row(1), hidden(2, 1, { malId: 100 })])
    expect(plan.links).toEqual([])
    expect(plan.skipped).toEqual([
      { artistId: 1, malId: 100, reason: 'mal-on-hidden' },
    ])
    expect(folded.malOnHidden).toEqual([{ artistId: 1, malIds: [100] }])
  })
  test('a mal_id held outside the group is taken', () => {
    const { plan } = run([row(1), row(9, { name: 'Other', malId: 100 })])
    expect(plan.skipped[0]?.reason).toBe('mal-held')
  })
})
