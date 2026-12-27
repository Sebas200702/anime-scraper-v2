import { describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildLoadSql,
  buildUndoSql,
  exportProduction,
} from '../../src/libs/images/magazines/export.js'
import {
  parseMagazineArgs,
  runMagazines,
} from '../../src/libs/images/magazines/run.js'

const logo = {
  src: 'https://x/500px-a.png',
  license: 'Public domain',
  licenseUrl: null,
  author: "O'Neil",
  filePageUrl: 'https://c/File:a',
}

const deps = (reviewed = new Map([[1, 'a.svg']])) => {
  const saved: Record<string, string> = {}
  const written: unknown[] = []
  return {
    saved,
    written,
    deps: {
      magazines: async () => [
        { magazineId: 1, name: 'Jump', qid: 'Q1' },
        { magazineId: 2, name: 'LaLa', qid: 'Q2' },
      ],
      files: async () =>
        new Map([
          ['Q1', ['a.svg']],
          ['Q2', ['b.svg']],
        ]),
      logos: async () =>
        new Map([
          ['a.svg', logo],
          ['b.svg', { ...logo, src: 'https://x/b.png' }],
        ]),
      reviewed,
      write: async (rows: unknown[]) => {
        written.push(...rows)
        return rows.length
      },
      save: async (name: string, text: string) => {
        saved[name] = text
      },
    },
  }
}

describe('runMagazines', () => {
  test('only files seen by eye; the rest is listed', async () => {
    const t = deps()
    expect(await runMagazines({ dry: true }, t.deps)).toEqual({
      planned: 1,
      written: 0,
      unreviewed: 1,
    })
    expect(t.written).toEqual([])
    expect(JSON.parse(t.saved['unreviewed.json']!)).toEqual([
      { magazineId: 2, name: 'LaLa', qid: 'Q2', files: ['b.svg'] },
    ])
  })
  test('writes rows with licence data and their undo', async () => {
    const t = deps()
    expect((await runMagazines({ dry: false }, t.deps)).written).toBe(1)
    expect(t.written).toEqual([{ magazineId: 1, ...logo }])
    expect(t.saved['undo.sql']).toContain(
      "DELETE FROM magazine_media WHERE magazine_id = 1 AND media_type = 'logo' AND source = 'wikimedia' AND src = 'https://x/500px-a.png';"
    )
  })
  test('parses --dry only', () => {
    expect(parseMagazineArgs(['--dry'])).toEqual({ dry: true })
    expect(() => parseMagazineArgs(['-x'])).toThrow('unknown flag -x')
  })
})

describe('production export', () => {
  const rows = [{ magazineId: 1, name: "Jump '9", ...logo }]
  test('matches by id and name, ledger, licence columns', () => {
    const sql = buildLoadSql(rows)
    expect(sql).toContain("(1, 'Jump ''9', 'https://x/500px-a.png'")
    expect(sql).toContain("'O''Neil'")
    expect(sql).toContain('g.name = s.name')
    expect(sql).toContain('magazine_logos_load_ledger')
    expect(sql).toContain('apply app migration 0059')
    expect(buildUndoSql()).toContain('USING magazine_logos_load_ledger l')
  })
  test('writes the files from a run', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mags-'))
    await Bun.write(join(dir, 'rows.json'), JSON.stringify(rows))
    expect((await exportProduction(dir, join(dir, 'out'))).logos).toBe(1)
    expect(await readFile(join(dir, 'out', 'SHA256SUMS'), 'utf8')).toContain(
      'load.sql'
    )
    await rm(dir, { recursive: true })
  })
})
