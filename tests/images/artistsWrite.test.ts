import { describe, expect, test } from 'bun:test'
import type { AtArtist } from '../../src/libs/images/artists/animethemes.js'
import type { Match } from '../../src/libs/images/artists/match.js'
import {
  idRows,
  imageRows,
  planIdWrites,
} from '../../src/libs/images/artists/plan.js'
import {
  undoIds,
  undoImages,
  undoLinks,
} from '../../src/libs/images/artists/undo.js'

const at: AtArtist = {
  id: 7,
  slug: 'kumi',
  names: ['Kumi Koda'],
  animeIds: [],
  titles: [],
  malPeople: [5],
  anilist: [1, 2],
  anidb: [],
  ann: [9],
  image: 'https://a.example/large.avif',
}
const matches = new Map<number, Match>([
  [1, { status: 'proven', at: 7, via: 'name+work' }],
  [2, { status: 'ambiguous' }],
])

describe('artist writes', () => {
  test('ids only for proven rows, one value per column', () => {
    expect(idRows(matches, [at])).toEqual([
      {
        artistId: 1,
        animethemesId: 7,
        animethemesSlug: 'kumi',
        malPersonId: 5,
        anilistId: null,
        anidbId: null,
        annId: 9,
      },
    ])
  })
  test('one large cover per proven artist, as poster', () => {
    expect(imageRows(matches, [at])).toEqual([
      {
        entityType: 'artist',
        entityId: 1,
        mediaType: 'poster',
        src: at.image!,
        size: null,
        source: 'animethemes',
      },
    ])
  })
  test('no image for a reviewed wrong cover, ids still written', () => {
    const excluded = { ...at, id: 91 }
    const found = new Map<number, Match>([
      [1, { status: 'proven', at: 91, via: 'name+work' }],
    ])
    expect(imageRows(found, [excluded])).toEqual([])
    expect(idRows(found, [excluded]).length).toBe(1)
  })
  test('fills only NULL columns of an existing row', () => {
    const rows = idRows(matches, [at])
    const out = planIdWrites(
      rows,
      new Map([[1, { artistId: 1, animethemesId: 3, annId: null }]])
    )
    expect(out.inserts).toEqual([])
    expect(out.updates[0]?.set).toEqual({
      animethemesSlug: 'kumi',
      malPersonId: 5,
      annId: 9,
    })
  })
  test('undo removes exactly what was written', () => {
    expect(
      undoIds({
        inserts: [{ artistId: 1 }],
        updates: [{ artistId: 2, set: { annId: 9 } }],
      } as never)
    ).toContain('DELETE FROM artist_external_ids WHERE artist_id IN (1);')
    expect(
      undoImages([{ artistId: 1, src: "https://a.example/o'k.avif" }])
    ).toContain("src = 'https://a.example/o''k.avif'")
    expect(undoLinks([{ artistId: 1, malId: 5 }])).toContain(
      'UPDATE artist SET mal_id = NULL WHERE id = 1 AND mal_id = 5;'
    )
  })
})
