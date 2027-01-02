import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import {
  OLYMPUS_ID,
  OlympusProvider,
} from '../src/libs/manga-providers/olympus-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const CATALOG_JSON = {
  data: [
    {
      id: 1,
      name: 'Guerra de Extinción',
      slug: 'guerra-de-extincion',
      type: 'novel',
    },
    {
      id: 1773,
      name: 'Guerra de Extinción',
      slug: 'guerra-de-extincion',
      type: 'comic',
    },
    {
      id: 4,
      name: 'BJ Archimago',
      slug: 'bj-arc10-05-2025himago5324',
      type: 'comic',
    },
  ],
}

const CHAPTERS_PAGE_1 = {
  data: [
    { id: 133258, name: '1', team: { id: 1, name: 'Olympus ' } },
    { id: 133298, name: '2', team: null },
  ],
  meta: { current_page: 1, last_page: 2, per_page: 2, total: 3 },
}

const CHAPTERS_PAGE_2 = {
  data: [
    { id: 133301, name: '2.5', team: { id: 1, name: 'Olympus' } },
    { id: 133302, name: 'extra', team: null },
  ],
  meta: { current_page: 2, last_page: 2, per_page: 2, total: 3 },
}

const PAGES_JSON = {
  chapter: {
    id: 133258,
    name: '1',
    pages: [
      'https://img.imolbl1.site/comics/1773/133258/01_01.webp',
      'http://insecure.example/01_02.webp',
      'not-a-url',
      'https://img.imolbl1.site/comics/1773/133258/01_02.webp',
    ],
  },
}

describe('OlympusProvider', () => {
  test('serves es images, matches catalog comics, paginates chapters and returns page images', async () => {
    const { fetchImpl } = createMockFetch([
      {
        match: '/api/series/list',
        reply: () => Response.json(CATALOG_JSON),
      },
      {
        match: '/api/series/guerra-de-extincion/chapters?page=1&direction=asc&type=comic',
        reply: () => Response.json(CHAPTERS_PAGE_1),
      },
      {
        match: '/api/series/guerra-de-extincion/chapters?page=2&direction=asc&type=comic',
        reply: () => Response.json(CHAPTERS_PAGE_2),
      },
      {
        match: '/api/capitulo/guerra-de-extincion/1?type=comic',
        reply: () => Response.json(PAGES_JSON),
      },
    ])
    const provider = new OlympusProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.id).toBe(OLYMPUS_ID)
    expect(provider.contentFormat).toBe('images')
    expect(provider.languages).toEqual(['es'])

    const hit = await provider.search({
      malId: 1773,
      titles: ['Guerra de Extinción'],
    })
    expect(hit).toEqual({
      ref: 'guerra-de-extincion',
      title: 'Guerra de Extinción',
    })

    const chapters = await provider.listChapters(hit!, ['es'])
    expect(chapters).toEqual([
      {
        language: 'es',
        number: '1',
        ref: 'guerra-de-extincion:1',
        groupName: 'Olympus',
      },
      {
        language: 'es',
        number: '2',
        ref: 'guerra-de-extincion:2',
      },
      {
        language: 'es',
        number: '2.5',
        ref: 'guerra-de-extincion:2.5',
        groupName: 'Olympus',
      },
    ])

    const pages = await provider.getPages('guerra-de-extincion:1')
    expect(pages).toEqual({
      pages: [
        { url: 'https://img.imolbl1.site/comics/1773/133258/01_01.webp' },
        { url: 'https://img.imolbl1.site/comics/1773/133258/01_02.webp' },
      ],
      headers: { Referer: 'https://olympusxyz.com/' },
    })
  })

  test('filters out novel-only entries and rejects invalid refs or languages', async () => {
    const { fetchImpl } = createMockFetch([
      {
        match: '/api/series/list',
        reply: () =>
          Response.json({
            data: [
              { id: 9, name: 'Only Novel', slug: 'only-novel', type: 'novel' },
            ],
          }),
      },
    ])
    const provider = new OlympusProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(
      await provider.search({ malId: 9, titles: ['Only Novel'] })
    ).toBeUndefined()
    expect(await provider.getPages('../bad/ref')).toBeUndefined()
    expect(await provider.getPages('guerra-de-extincion:abc')).toBeUndefined()
    expect(
      await provider.listChapters(
        { ref: '../escape', title: 'Bad' },
        ['es']
      )
    ).toEqual([])
    expect(
      await provider.listChapters(
        { ref: 'guerra-de-extincion', title: 'Guerra de Extinción' },
        ['en']
      )
    ).toEqual([])
    expect(
      new OlympusProvider({ enabled: false, store: createMemoryStore() })
        .languages
    ).toEqual([])
  })

  test('degrades cleanly on HTTP 500', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new OlympusProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(
      await provider.search({ malId: 1, titles: ['Test'] })
    ).toBeUndefined()
    expect(
      await provider.listChapters({ ref: 'test', title: 'Test' }, ['es'])
    ).toEqual([])
    expect(await provider.getPages('test:1')).toBeUndefined()
  })

  test('serves type=novel entries as text chapters with novel: refs', async () => {
    const { fetchImpl } = createMockFetch([
      {
        match: '/api/series/list',
        reply: () =>
          Response.json({
            data: [
              {
                id: 1,
                name: 'Roman Emperador (Novela)',
                slug: 'roman-emperador-novela',
                type: 'novel',
              },
              {
                id: 2,
                name: 'Roman Emperador',
                slug: 'roman-emperador-comic',
                type: 'comic',
              },
            ],
          }),
      },
      {
        match:
          '/api/series/roman-emperador-novela/chapters?page=1&direction=asc&type=novel',
        reply: () =>
          Response.json({
            data: [{ id: 441, name: '1', team: null }],
            meta: { current_page: 1, last_page: 1, per_page: 40, total: 1 },
          }),
      },
      {
        match: '/api/capitulo/roman-emperador-novela/1?type=novel',
        reply: () =>
          Response.json({
            chapter: {
              id: 441,
              name: '1',
              content:
                '<p><strong>Cap&amp;1</strong><br><br>Primera l&#237;nea &amp; m&aacute;s.</p><p>Segunda &quot;l&#39;nea&quot;</p>',
            },
          }),
      },
    ])
    const provider = new OlympusProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(provider.supportedMediaKinds).toEqual(['comic', 'novel'])

    const hit = await provider.search({
      malId: 1,
      type: 'light_novel',
      titles: ['Roman Emperador'],
    })
    expect(hit).toEqual({
      ref: 'novel:roman-emperador-novela',
      title: 'Roman Emperador (Novela)',
    })

    const chapters = await provider.listChapters(hit!, ['es'])
    expect(chapters).toEqual([
      { language: 'es', number: '1', ref: 'novel:roman-emperador-novela:1' },
    ])

    const pages = await provider.getPages('novel:roman-emperador-novela:1')
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: ['Cap&1', 'Primera línea & m&aacute;s.', 'Segunda "l\'nea"'],
    })
  })
})
