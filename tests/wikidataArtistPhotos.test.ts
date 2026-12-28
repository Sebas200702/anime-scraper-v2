import { describe, expect, test } from 'bun:test'
import { findPhotos } from '../src/libs/images/wikidata/photos/find.js'
import { judge } from '../src/libs/images/wikidata/photos/judge.js'
import { parsePhotos } from '../src/libs/images/wikidata/photos/query.js'
import {
  photoSql,
  photoUndoSql,
} from '../src/libs/images/wikidata/photos/sql.js'

const file = (name: string) => ({
  value: `http://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}`,
})

const row = (item: string, name: string, rank: string, extra = {}) => ({
  key: { value: item },
  item: { value: `http://www.wikidata.org/entity/${item}` },
  img: file(name),
  rank: { value: `http://wikiba.se/ontology#${rank}Rank` },
  ...extra,
})

const info = (meta: Record<string, string> = {}, extra = {}) => ({
  mime: 'image/jpeg',
  width: 800,
  height: 1000,
  descriptionurl: 'https://commons.wikimedia.org/wiki/File:A.jpg',
  url: 'https://upload.wikimedia.org/a.jpg',
  extmetadata: Object.fromEntries(
    Object.entries({
      LicenseShortName: 'CC BY-SA 4.0',
      LicenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
      ...meta,
    }).map(([k, value]) => [k, { value }])
  ),
  ...extra,
})

const person = { born: 1946, died: 1991, began: null }

describe('artist photos from Wikidata', () => {
  test('takes the preferred picture, then a normal one', () => {
    const found = parsePhotos({
      results: {
        bindings: [
          row('Q1', 'b.jpg', 'Normal'),
          row('Q1', 'z.jpg', 'Preferred', {
            born: { value: '1946-09-05T00:00:00Z' },
          }),
        ],
      },
    })
    expect(found.get('Q1')).toEqual({
      files: ['z.jpg', 'b.jpg'],
      born: 1946,
      died: null,
      began: null,
    })
  })

  test('keeps free licences and reads the credit as plain text', () => {
    const verdict = judge(
      'A.jpg',
      info({ Artist: '<a href="x">Ann &amp; Bo</a>' }),
      person
    )
    expect(verdict).toMatchObject({
      license: 'CC BY-SA 4.0',
      author: 'Ann & Bo',
      needsCredit: true,
    })
    expect(
      judge('A.jpg', info({ Artist: 'Unknown author Unknown author' }), person)
    ).toMatchObject({ author: 'Unknown author' })
    for (const free of ['Public domain', 'CC0'])
      expect(
        judge('A.jpg', info({ LicenseShortName: free }), person)
      ).toMatchObject({ needsCredit: false })
  })

  test('skips what is not free or not a picture of them', () => {
    const skip = (name: string, meta = {}, extra = {}) =>
      (judge(name, info(meta, extra), person) as { skipped: string }).skipped
    expect(skip('A.jpg', { LicenseShortName: 'CC BY-NC 2.0' })).toBe('licence')
    expect(skip('A.jpg', { LicenseShortName: 'GFDL' })).toBe('licence')
    expect(skip('A logo.jpg')).toBe('subject')
    expect(skip('A.jpg', { Categories: 'Statues of A|Music' })).toBe('subject')
    expect(skip('A.svg', {}, { mime: 'image/svg+xml' })).toBe('format')
    expect(skip('A.jpg', { DateTimeOriginal: '2011-05-01' })).toBe('date')
    expect(skip('A.jpg', {}, { width: 3000, height: 600 })).toBe('shape')
  })

  test('asks in batches and stores the staff shape, stopping at the deadline', async () => {
    const subjects = [{ id: 1, name: 'A', item: 'Q1' }]
    const sparql = {
      query: async () => ({
        results: { bindings: [row('Q1', 'A b.jpg', 'Normal')] },
      }),
    }
    const post = async () => ({
      query: { pages: [{ title: 'File:A b.jpg', imageinfo: [info()] }] },
    })
    const found = await findPhotos(subjects, { sparql, post })
    expect(found.photos[0]).toMatchObject({
      id: 1,
      src: 'https://commons.wikimedia.org/wiki/Special:FilePath/A%20b.jpg?width=600',
    })
    const late = await findPhotos(subjects, { sparql, post }, 0)
    expect(late.asked).toEqual([])
  })

  test('the SQL fills only artists without a picture and can be undone', () => {
    const sql = photoSql([
      {
        id: 1,
        name: "O'A",
        src: 's',
        license: 'CC0',
        licenseUrl: null,
        author: null,
        filePageUrl: 'p',
        needsCredit: false,
      },
    ])
    expect(sql).toContain("(1, 'O''A', 's'")
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM artist_media')
    expect(sql).toContain('\\if :has_credit')
    expect(photoUndoSql()).toContain("source = 'wikidata'")
  })
})
