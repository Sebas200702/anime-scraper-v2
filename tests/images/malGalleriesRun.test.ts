import { describe, expect, test } from 'bun:test'
import { parseGalleryArgs } from '../../src/libs/images/malGalleries/args.js'
import type { GalleryFetch } from '../../src/libs/images/malGalleries/client.js'
import { runKind } from '../../src/libs/images/malGalleries/run.js'

const cdn = 'https://cdn.myanimelist.net'
const page = (...hrefs: string[]) =>
  hrefs.map((h) => `<a class="js-picture-gallery" href="${h}"></a>`).join('')

describe('runKind', () => {
  const pages: Record<number, GalleryFetch> = {
    1: {
      status: 'ok',
      cached: false,
      html: page(
        `${cdn}/images/characters/1/1.jpg`,
        `${cdn}/images/characters/1/2.jpg`,
        `${cdn}/images/questionmark_23.gif`
      ),
    },
    2: { status: 'not_found', cached: false },
    3: {
      status: 'ok',
      cached: true,
      html: page(`${cdn}/images/characters/1/3.jpg`),
    },
    4: { status: 'failed', reason: 'HTTP 503' },
  }

  test('reports pages, cache hits, 404s, images, inserted, placeholders and failures', async () => {
    const inserted: number[] = []
    const stats = await runKind('character', [1, 2, 3, 4], {
      concurrency: 2,
      dry: false,
      fetchPage: async (_k, id) => pages[id] as GalleryFetch,
      insert: async (_k, id, images) => {
        inserted.push(id)
        return {
          found: images.length,
          fresh: images.length,
          inserted: images.length,
        }
      },
      shouldAbort: () => false,
    })
    expect(stats).toMatchObject({
      targets: 4,
      pagesFetched: 2,
      cacheHits: 1,
      notFound: 1,
      failed: 1,
      imagesFound: 3,
      inserted: 3,
      placeholderSkipped: 1,
    })
    expect(inserted.sort()).toEqual([1, 3])
    expect(stats.notFoundIds).toEqual([2])
  })

  test('dry run passes dry=true to insert and reports zero inserted', async () => {
    const seen: boolean[] = []
    const stats = await runKind('anime', [1], {
      concurrency: 1,
      dry: true,
      fetchPage: async () => pages[1] as GalleryFetch,
      insert: async (_k, _id, images, dry) => {
        seen.push(dry)
        return { found: images.length, fresh: images.length, inserted: 0 }
      },
      shouldAbort: () => false,
    })
    expect(seen).toEqual([true])
    expect(stats.inserted).toBe(0)
    expect(stats.wouldInsert).toBe(2)
  })

  test('stops taking targets once shouldAbort turns true', async () => {
    let calls = 0
    const stats = await runKind('people', [1, 2, 3, 4, 5, 6], {
      concurrency: 1,
      dry: true,
      fetchPage: async () => {
        calls++
        return { status: 'failed', reason: 'HTTP 429' }
      },
      insert: async () => ({ found: 0, fresh: 0, inserted: 0 }),
      shouldAbort: () => calls >= 2,
    })
    expect(calls).toBe(2)
    expect(stats.aborted).toBe(true)
  })
})

describe('parseGalleryArgs', () => {
  test('defaults', () => {
    expect(parseGalleryArgs([])).toEqual({
      kinds: ['anime', 'character', 'people'],
      dry: false,
      limit: undefined,
      concurrency: undefined,
      allCharacters: false,
      perProxy: 3,
      gapMs: 1000,
    })
  })

  test('flags', () => {
    expect(
      parseGalleryArgs([
        '--entity',
        'characters',
        '--dry',
        '--limit',
        '100',
        '--concurrency',
        '20',
        '--all-characters',
      ])
    ).toEqual({
      kinds: ['character'],
      dry: true,
      limit: 100,
      concurrency: 20,
      allCharacters: true,
      perProxy: 3,
      gapMs: 1000,
    })
  })

  test('rejects bad values', () => {
    expect(() => parseGalleryArgs(['--entity', 'nope'])).toThrow()
    expect(() => parseGalleryArgs(['--limit', '0'])).toThrow()
  })
})
