import { describe, expect, test } from 'bun:test'
import {
  saveCredited,
  staffPictures,
} from '../src/libs/images/wikidata/photos/credit.js'
import { fileOfSrc } from '../src/libs/images/wikidata/photos/find.js'
import {
  staffCreditSql,
  staffCreditUndoSql,
} from '../src/libs/images/wikidata/photos/staffSql.js'
import type { NewMedia } from '../src/types/index.js'

const src = (name: string) =>
  `https://commons.wikimedia.org/wiki/Special:FilePath/${name}?width=600`

const item = (id: number, name: string): NewMedia => ({
  entityType: 'staff',
  entityId: id,
  mediaType: 'poster',
  src: src(name),
  size: null,
  source: 'wikidata',
  priority: 50,
})

const post = async () => ({
  query: {
    pages: [
      ['a', 'CC0'],
      ['b', 'CC BY 4.0'],
      ['c', 'GFDL'],
    ].map(([k, licence]) => ({
      title: `File:${k} x.jpg`,
      imageinfo: [
        {
          mime: 'image/jpeg',
          width: 500,
          height: 600,
          extmetadata: {
            LicenseShortName: { value: licence },
            LicenseUrl: {
              value: 'https://creativecommons.org/licenses/by/4.0',
            },
          },
        },
      ],
    })),
  },
})

const run = async (columns: boolean) => {
  const plain: NewMedia[] = []
  const credited: { entityId: number; license: string }[] = []
  const rows = await staffPictures(
    [item(1, 'a%20x.jpg'), item(2, 'b%20x.jpg'), item(3, 'c%20x.jpg')],
    post
  )
  const saved = await saveCredited(rows, {
    columns: async () => columns,
    plain: async (some) => plain.push(...some) && some.length,
    credited: async (some) => credited.push(...some) && some.length,
  })
  return { saved, plain, credited }
}

describe('credits of Wikidata pictures', () => {
  test('without the columns only what needs no credit is stored', async () => {
    const out = await run(false)
    expect(out.saved).toBe(1)
    expect(out.plain).toEqual([item(1, 'a%20x.jpg')])
    expect(out.credited).toEqual([])
  })

  test('with the columns CC BY goes in too, with its credit', async () => {
    const out = await run(true)
    expect(out.saved).toBe(2)
    expect(out.plain).toEqual([])
    expect(out.credited.map((r) => [r.entityId, r.license])).toEqual([
      [1, 'CC0'],
      [2, 'CC BY 4.0'],
    ])
  })

  test('reads the file name of a stored URL', () => {
    expect(fileOfSrc(src('a%20x.jpg'))).toBe('a x.jpg')
    expect(fileOfSrc('https://example.org/a.jpg')).toBeNull()
  })

  test('the backlog SQL fills only empty credits and stops without columns', () => {
    const sql = staffCreditSql([
      {
        src: "s'1",
        license: 'CC0',
        licenseUrl: null,
        author: 'A',
        filePageUrl: 'p',
        needsCredit: false,
      },
    ])
    expect(sql).toContain('RAISE EXCEPTION')
    expect(sql).toContain("('s''1', 'CC0', NULL, 'A', 'p')")
    expect(sql).toContain('m.license IS NULL')
    expect(staffCreditUndoSql()).toContain('license = NULL')
  })
})
