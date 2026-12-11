import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMangadexClient } from '../../src/libs/images/mangadex/client.js'
import {
  type MangaMediaRow,
  type MangaMediaWriter,
  insertMangaFresh,
  toRows,
} from '../../src/libs/images/mangadex/media.js'
import {
  coverUrl,
  parseCoverList,
  selectCovers,
  verifySearch,
} from '../../src/libs/images/mangadex/parse.js'
import { runMangadex } from '../../src/libs/images/mangadex/run.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../src/libs/images/mangadex/state.js'

const fx = (n: string) =>
  JSON.parse(readFileSync(`tests/fixtures/images/mangadex/${n}`, 'utf8'))
const BERSERK = '801513ba-a712-498c-8f57-cae55b38cc92'
const scratch = () => createJsonStore(mkdtempSync(join(tmpdir(), 'md-')))

describe('mangadex parsing', () => {
  test('accepts only the hit whose links.mal equals our id', () => {
    const ok = verifySearch(2, fx('search.json'))
    expect(ok).toEqual({
      kind: 'match',
      manga: {
        mangaId: BERSERK,
        mainCover: '81e1c82d-6672-400c-8c58-4ff9bfb89031.jpg',
      },
    })
    expect(verifySearch(3, fx('search.json')).kind).toBe('none')
  })

  test('two different manga claiming the same MAL id are ambiguous', () => {
    const json = fx('search.json')
    json.data[1].attributes.links.mal = '2'
    expect(verifySearch(2, json).kind).toBe('ambiguous')
  })

  test('cover list keeps own safe files only; urls use the 512 rendition', () => {
    const files = parseCoverList(BERSERK, fx('covers.json'))
    expect(files).toEqual([
      'a1.jpg',
      'a2.jpg',
      '81e1c82d-6672-400c-8c58-4ff9bfb89031.jpg',
    ])
    expect(coverUrl(BERSERK, 'a1.jpg')).toBe(
      `https://uploads.mangadex.org/covers/${BERSERK}/a1.jpg.512.jpg`
    )
  })

  test('main cover first, deduped, capped at 5', () => {
    const urls = selectCovers(BERSERK, 'm.jpg', [
      'm.jpg',
      'a.jpg',
      'b.jpg',
      'c.jpg',
      'd.jpg',
      'e.jpg',
    ])
    expect(urls).toHaveLength(5)
    expect(urls[0]).toContain('/m.jpg.512.jpg')
  })
})

describe('mangadex client + run', () => {
  const pool = (urls: string[]) => ({
    request: async (url: string) => {
      urls.push(url)
      const body = url.includes('/cover?')
        ? fx('covers.json')
        : fx('search.json')
      return {
        status: 200,
        text: JSON.stringify(body),
        headers: { get: () => null },
      }
    },
  })

  test('403/429 raises the ban error', async () => {
    const client = createMangadexClient({
      pool: {
        request: async () => ({
          status: 429,
          text: '',
          headers: { get: () => null },
        }),
      },
      store: scratch(),
    })
    await expect(client.findManga(2, ['Berserk'])).rejects.toThrow('stopping')
  })

  test('run inserts verified covers via the writer, skips existing, dry is inert', async () => {
    const inserted: MangaMediaRow[] = []
    const existing = new Set([`2|${coverUrl(BERSERK, 'a1.jpg')}`])
    const writer: MangaMediaWriter = {
      existingKeys: async () => existing,
      insert: async (rows) => (inserted.push(...rows), rows.length),
    }
    const mk = async (dry: boolean) => {
      const client = createMangadexClient({ pool: pool([]), store: scratch() })
      return runMangadex(
        [
          { malId: 2, titles: ['Berserk'] },
          { malId: 3, titles: ['Nope'] },
        ],
        {
          client,
          writer,
          processed: await createProcessedSet(scratch()),
          dry,
          concurrency: 2,
        }
      )
    }
    const dry = await mk(true)
    expect(inserted).toHaveLength(0)
    expect(dry).toMatchObject({ verified: 1, noMatch: 1 })

    const real = await mk(false)
    expect(real).toMatchObject({
      verified: 1,
      noMatch: 1,
      skippedExisting: 1,
      inserted: 2,
    })
    expect(
      inserted.every(
        (r) =>
          r.mangaId === 2 &&
          r.mediaType === 'cover' &&
          r.source === 'mangadex' &&
          r.priority === 35
      )
    ).toBe(true)
  })

  test('placeholder urls are never inserted', async () => {
    const writer: MangaMediaWriter = {
      existingKeys: async () => new Set(),
      insert: async () => {
        throw new Error('must not insert')
      },
    }
    const r = await insertMangaFresh(
      toRows(1, ['https://cdn.myanimelist.net/images/questionmark_23.gif']),
      writer,
      false
    )
    expect(r).toMatchObject({ skippedPlaceholder: 1, inserted: 0 })
  })
})

describe('mangadex transient failures', () => {
  const okPool = (failTitle: string) => ({
    request: async (url: string) => {
      if (url.includes(`title=${failTitle}&`))
        return { status: 408, text: '', headers: { get: () => null } }
      const body = url.includes('/cover?')
        ? fx('covers.json')
        : fx('search.json')
      return {
        status: 200,
        text: JSON.stringify(body),
        headers: { get: () => null },
      }
    },
  })
  const deps = (pool: ReturnType<typeof okPool>, max?: number) => ({
    client: createMangadexClient({ pool, store: scratch() }),
    writer: {
      existingKeys: async () => new Set<string>(),
      insert: async () => 0,
    } satisfies MangaMediaWriter,
    processed: {
      has: () => false,
      add: () => undefined,
      size: () => 0,
      save: async () => {},
    },
    dry: true,
    concurrency: 1,
    maxFailureStreak: max,
  })

  test('a 408 fails only that target and the run continues', async () => {
    const report = await runMangadex(
      [
        { malId: 1, titles: ['Broken'] },
        { malId: 2, titles: ['Berserk'] },
      ],
      deps(okPool('Broken'))
    )
    expect(report.failed).toBe(1)
    expect(report.verified).toBe(1)
  })

  test('a long streak of failures stops the run', async () => {
    const targets = [1, 2, 3, 4].map((malId) => ({
      malId,
      titles: ['Broken'],
    }))
    const error = await runMangadex(targets, deps(okPool('Broken'), 3)).catch(
      (e) => e
    )
    expect(error.name).toBe('FailureStreakError')
    expect(error.report.failed).toBe(3)
  })
})
