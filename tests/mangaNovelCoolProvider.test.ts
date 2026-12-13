import { describe, expect, test } from 'bun:test'
import { parseChapterNumber } from '../src/libs/manga-providers/chapter-number.js'
import { isNovelCoolEnabled } from '../src/libs/manga-providers/novelcool-constants.js'
import { NovelCoolProvider } from '../src/libs/manga-providers/novelcool-provider.js'
import {
  createMockFetch,
  readFixture,
} from './fixtures/manga-shared/mock-fetch.js'

const DIR = 'manga-novelcool'
const WWW = 'https://www.novelcool.com'
const lookup = { malId: 116778, titles: ['Chainsaw Man'] }
const state = (paths: Record<string, string>) =>
  JSON.stringify({ titles: ['Chainsaw Man'], paths })

const routes = [
  {
    match: `${WWW}/search/?name=`,
    reply: readFixture(DIR, 'search-chainsaw.html'),
  },
  {
    match: `${WWW}/novel/Chainsaw-Man.html`,
    reply: readFixture(DIR, 'series-chainsaw.html'),
  },
  {
    match: `${WWW}/chapter/Ch-210/13645299.html`,
    reply: readFixture(DIR, 'chapter-210.html'),
  },
  {
    match: '13645299-10-1.html',
    reply: readFixture(DIR, 'reader-batch-1.html'),
  },
  {
    match: '13645299-10-2.html',
    reply: readFixture(DIR, 'reader-batch-2.html'),
  },
]
const make = (extra: object = {}, list = routes) => {
  const mock = createMockFetch(list)
  return {
    ...mock,
    provider: new NovelCoolProvider({
      fetchImpl: mock.fetchImpl,
      intervalMs: 0,
      ...extra,
    }),
  }
}

describe('NovelCoolProvider', () => {
  test('languages map to verified hosts only', () => {
    const { provider } = make()
    expect(provider.id).toBe('novelcool')
    expect([...provider.languages].sort()).toEqual([
      'de',
      'en',
      'es',
      'fr',
      'it',
      'pt-BR',
    ])
  })

  test('search matches the exact manga title, skipping doujin and non-manga', async () => {
    const { provider, calls } = make()
    const series = await provider.search(lookup)
    expect(series?.title).toBe('Chainsaw Man')
    expect(JSON.parse(series?.ref ?? '{}').paths).toEqual({
      www: '/novel/Chainsaw-Man.html',
    })
    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/search/')
    expect(url.searchParams.get('name')).toBe('Chainsaw Man')
    expect(calls).toHaveLength(1)
  })

  test('search falls back to other hosts and rejects near matches', async () => {
    const es = createMockFetch([
      {
        match: 'https://es.novelcool.com/search/',
        reply: readFixture(DIR, 'search-chainsaw.html').replaceAll(
          'www.novelcool',
          'es.novelcool'
        ),
      },
    ])
    const provider = new NovelCoolProvider({
      fetchImpl: es.fetchImpl,
      intervalMs: 0,
    })
    const found = await provider.search(lookup)
    expect(JSON.parse(found?.ref ?? '{}').paths).toEqual({
      es: '/novel/Chainsaw-Man.html',
    })
    expect(
      await make().provider.search({ malId: 1, titles: ['Chainsaw'] })
    ).toBeUndefined()
  })

  test('listChapters reads the reader select, skips unnumbered and duplicates', async () => {
    const { provider, calls } = make()
    const chapters = await provider.listChapters(
      {
        ref: state({ www: '/novel/Chainsaw-Man.html' }),
        title: 'Chainsaw Man',
      },
      ['en']
    )
    expect(calls.map((c) => c.url)).toEqual([
      `${WWW}/novel/Chainsaw-Man.html`,
      `${WWW}/chapter/Ch-210/13645299.html`,
    ])
    expect(chapters).toEqual([
      {
        language: 'en',
        number: 'Ch.210'.replace('Ch.', ''),
        ref: 'www:/chapter/Ch-210/13645299',
      },
      { language: 'en', number: '209', ref: 'www:/chapter/Ch-209/13631759' },
      {
        language: 'en',
        number: '207.5',
        ref: 'www:/chapter/Ch-207-5/11681065',
      },
      {
        language: 'en',
        number: '21',
        title: 'The Taste of a Kiss',
        ref: 'www:/chapter/Chapter-21-The-Taste-of-a-Kiss/3314653',
      },
    ])
  })

  test('listChapters ignores unsupported languages and bad refs', async () => {
    const { provider, calls } = make()
    const series = {
      ref: state({ www: '/novel/Chainsaw-Man.html' }),
      title: 'x',
    }
    expect(await provider.listChapters(series, ['ja', 'ru'])).toEqual([])
    expect(
      await provider.listChapters({ ref: 'not json', title: 'x' }, ['en'])
    ).toEqual([])
    expect(calls).toHaveLength(0)
  })

  test('getPages loads 10-image batches with a Referer and dedupes', async () => {
    const { provider, calls } = make()
    const pages = await provider.getPages('www:/chapter/Ch-210/13645299', 'en')
    expect(calls.map((c) => c.url)).toEqual([
      `${WWW}/chapter/Ch-210/13645299-10-1.html`,
      `${WWW}/chapter/Ch-210/13645299-10-2.html`,
    ])
    expect(pages?.pages.map((p) => p.url.split('/').pop())).toEqual([
      'p01.webp?acc=k&exp=1797344884',
      'p02.webp?acc=k&exp=1797344884',
      'p11.webp?acc=k&exp=1797344884',
    ])
    expect(pages?.headers).toEqual({ Referer: `${WWW}/` })
  })

  test('getPages rejects malformed refs without fetching', async () => {
    const { provider, calls } = make()
    expect(await provider.getPages('evil:/chapter/a/1')).toBeUndefined()
    expect(await provider.getPages('www:/etc/passwd')).toBeUndefined()
    expect(calls).toHaveLength(0)
  })

  test('blocked or empty responses never throw', async () => {
    const down = make({}, [])
    expect(await down.provider.search(lookup)).toBeUndefined()
    expect(
      await down.provider.listChapters(
        { ref: state({ www: '/novel/Chainsaw-Man.html' }), title: 'x' },
        ['en']
      )
    ).toEqual([])
    expect(
      await down.provider.getPages('www:/chapter/Ch-210/13645299')
    ).toBeUndefined()
    const challenge = make({}, [
      { match: 'novelcool', reply: '<html>Just a moment...</html>' },
    ])
    expect(await challenge.provider.search(lookup)).toBeUndefined()
    expect(
      await challenge.provider.getPages('www:/chapter/Ch-210/13645299')
    ).toBeUndefined()
  })

  test('kill switch disables every method', async () => {
    const { provider, calls } = make({ enabled: false })
    expect(provider.languages).toEqual([])
    expect(await provider.search(lookup)).toBeUndefined()
    expect(
      await provider.listChapters(
        { ref: state({ www: '/novel/Chainsaw-Man.html' }), title: 'x' },
        ['en']
      )
    ).toEqual([])
    expect(
      await provider.getPages('www:/chapter/Ch-210/13645299')
    ).toBeUndefined()
    expect(calls).toHaveLength(0)
    expect(isNovelCoolEnabled({})).toBe(true)
    expect(isNovelCoolEnabled({ MANGA_NOVELCOOL_ENABLED: 'false' })).toBe(false)
    expect(isNovelCoolEnabled({ MANGA_NOVELCOOL_ENABLED: '0' })).toBe(false)
    expect(isNovelCoolEnabled({ MANGA_NOVELCOOL_ENABLED: '1' })).toBe(true)
  })

  test('localized chapter labels are numbered', () => {
    expect(parseChapterNumber('Kapitel 100')).toBe('100')
    expect(parseChapterNumber('Capítulo 221 Batalla segura')).toBe('221')
    expect(parseChapterNumber('Chapitre 150')).toBe('150')
    expect(parseChapterNumber('Capitolo 228')).toBe('228')
    expect(parseChapterNumber('Ch.207.5')).toBe('207.5')
  })
})
