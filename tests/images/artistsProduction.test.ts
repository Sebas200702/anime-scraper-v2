import { describe, expect, test } from 'bun:test'
import {
  buildLoadSql,
  buildUndoSql,
  selectImported,
} from '../../src/libs/images/artists/production.js'

const snapshot = {
  artists: [
    { id: 1, name: "O'Brien" },
    { id: 2, name: 'Other' },
  ],
  ids: [
    { artist_id: 1, animethemes_id: 7, animethemes_slug: 'o', ann_id: null },
    { artist_id: 2, animethemes_id: 8, animethemes_slug: 'x' },
  ],
  media: [
    { artist_id: 1, media_type: 'poster', src: 'https://a.example/1.jpg' },
    { artist_id: 2, media_type: 'poster', src: 'https://a.example/2.jpg' },
  ],
}
const run = {
  idArtists: [1],
  images: [{ artistId: 1, src: 'https://a.example/1.jpg' }],
  links: [{ artistId: 1, malId: 100 }],
}

describe('selectImported', () => {
  test('keeps only what the run wrote, with the artist name', () => {
    const data = selectImported(snapshot, run)
    expect(data.ids.map((r) => [r.artistId, r.name])).toEqual([[1, "O'Brien"]])
    expect(data.images.length).toBe(1)
    expect(data.links).toEqual([{ artistId: 1, name: "O'Brien", malId: 100 }])
  })
  test('leaves out a reviewed image but keeps the ids and the link', () => {
    const excluded = {
      ...snapshot,
      ids: [{ artist_id: 1, animethemes_id: 91 }],
    }
    const data = selectImported(excluded, run)
    expect([data.ids.length, data.images.length, data.links.length]).toEqual([
      1, 0, 1,
    ])
  })
  test('fails when the snapshot lacks a row of the run', () => {
    expect(() =>
      selectImported(snapshot, { ...run, idArtists: [1, 3] })
    ).toThrow('3')
  })
})

describe('production SQL', () => {
  const load = buildLoadSql(selectImported(snapshot, run))
  test('guards the tables, quotes values and never overwrites', () => {
    expect(load).toContain('apply app migration 0054 first')
    expect(load).toContain("'O''Brien'")
    expect(load).toContain('lock_timeout')
    expect(load).toContain('ON CONFLICT (artist_id) DO NOTHING')
    expect(load).toContain('merged_into')
    // The only upsert is the ledger's own row id.
    expect(load.match(/DO UPDATE SET \w+/g)).toEqual(['DO UPDATE SET row_id'])
    expect([
      load.match(/^BEGIN;/gm)?.length,
      load.match(/^COMMIT;/gm)?.length,
    ]).toEqual([1, 1])
  })
  test('undo works from the ledger only', () => {
    const undo = buildUndoSql()
    expect(undo).toContain('artist_images_load_ledger')
    expect(undo).not.toContain('https://')
  })
})
