import { describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildLoadSql,
  buildUndoSql,
  exportProduction,
} from '../../src/libs/images/studios/export.js'
import {
  parseStudioArgs,
  runStudios,
} from '../../src/libs/images/studios/run.js'

const deps = (
  excluded = new Map<number, string>(),
  reviewed = new Map<number, { companyId: number; reason: string }>()
) => {
  const saved: Record<string, string> = {}
  const written: unknown[] = []
  const anime = { animeId: 1, tmdbId: 5, movie: false }
  return {
    saved,
    written,
    deps: {
      studios: async () => [
        { producerId: 4, names: ["Bones '99"], anime: [anime] },
      ],
      companies: async () => [{ id: 10, name: "Bones '99" }],
      logo: async () => 'https://image.tmdb.org/t/p/original/l.png',
      excluded,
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

describe('parseStudioArgs', () => {
  test('knows --dry and refuses the rest', () => {
    expect(parseStudioArgs(['--dry'])).toEqual({ dry: true })
    expect(() => parseStudioArgs(['--nope'])).toThrow('unknown flag --nope')
  })
})

describe('runStudios', () => {
  test('a dry run plans, reports and writes nothing', async () => {
    const t = deps()
    const out = await runStudios({ dry: true }, t.deps)
    expect(out).toEqual({ planned: 1, written: 0, doubtful: 0 })
    expect(t.written).toEqual([])
    expect(JSON.parse(t.saved['rows.json']!)).toMatchObject([
      { producerId: 4, name: "Bones '99", companyId: 10, shared: 1 },
    ])
    expect(t.saved['undo.sql']).toBeUndefined()
  })
  test('writes one logo row and its undo', async () => {
    const t = deps()
    const out = await runStudios({ dry: false }, t.deps)
    expect(out.written).toBe(1)
    expect(t.written).toEqual([
      {
        entityType: 'producer',
        entityId: 4,
        mediaType: 'logo',
        src: 'https://image.tmdb.org/t/p/original/l.png',
        size: null,
        source: 'tmdb',
      },
    ])
    expect(t.saved['undo.sql']).toContain(
      "DELETE FROM producer_media WHERE producer_id = 4 AND media_type = 'logo' AND source = 'tmdb' AND src = 'https://image.tmdb.org/t/p/original/l.png';"
    )
  })
  test('an excluded studio gets no logo', async () => {
    const t = deps(new Map([[4, 'parent logo']]))
    expect((await runStudios({ dry: false }, t.deps)).planned).toBe(0)
  })
})

describe('reviewed exceptions', () => {
  const doubtful = async (companyId: number) => {
    const t = deps(new Map(), new Map([[4, { companyId, reason: 'seen' }]]))
    t.deps.companies = async () => [{ id: 10, name: "Bones '99 Inc." }]
    return runStudios({ dry: true }, t.deps)
  }
  test('writes a doubtful match only for the reviewed company', async () => {
    expect(await doubtful(10)).toEqual({ planned: 1, written: 0, doubtful: 0 })
    expect(await doubtful(11)).toEqual({ planned: 0, written: 0, doubtful: 1 })
  })
})

describe('production export', () => {
  const rows = [{ producerId: 4, name: "Bones '99", src: 'https://x/l.png' }]
  test('guards by id and name, only studios without a logo, ledger', () => {
    const sql = buildLoadSql(rows)
    expect(sql).toContain("(4, 'Bones ''99', 'https://x/l.png')")
    expect(sql).toContain('t.title = s.name')
    expect(sql).toContain("m.media_type = 'logo'")
    expect(sql).toContain('studio_logos_load_ledger')
  })
  test('one load for several runs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'studios-'))
    const run = async (name: string, value: unknown) => {
      const path = join(dir, name)
      await Bun.write(join(path, 'rows.json'), JSON.stringify(value))
      return path
    }
    const out = join(dir, 'out')
    const result = await exportProduction(
      [await run('a', rows), await run('b', [{ ...rows[0], producerId: 5 }])],
      out
    )
    expect(result.logos).toBe(2)
    expect(await readFile(join(out, 'load.sql'), 'utf8')).toContain('(5, ')
    await rm(dir, { recursive: true })
  })
  test('undo deletes only ledger rows', () => {
    expect(buildUndoSql()).toContain('USING studio_logos_load_ledger l')
  })
})
