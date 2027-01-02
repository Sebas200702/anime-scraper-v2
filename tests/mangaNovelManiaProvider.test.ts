import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import {
  NOVELMANIA_ID,
  NovelManiaProvider,
} from '../src/libs/manga-providers/novelmania-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_JSON = {
  success: true,
  data: [
    {
      slug: 'adult-novel',
      title: 'Adult Entry',
      adultContent: true,
    },
    {
      slug: '86-oitenta-e-seis',
      title: '86: Eighty Six',
      adultContent: false,
    },
  ],
}

const CHAPTERS_PAGE_1 = {
  success: true,
  data: Array.from({ length: 20 }, (_, i) => ({
    slug: `volume-1-capitulo-${i + 1}`,
    title: `Capítulo ${i + 1}: Teste`,
    longTitle: `Volume 1 – Capítulo ${i + 1}`,
    position: i + 1,
  })),
}

const CHAPTERS_PAGE_2 = {
  success: true,
  data: [
    {
      slug: 'volume-1-epilogo',
      title: 'Epílogo',
      longTitle: 'Volume 1 – Epílogo',
      position: 21,
    },
  ],
}

const CHAPTER_HTML = `
<html>
  <body>
    <header><p>Header noise</p></header>
    <article>
      <p>Primeiro par&aacute;grafo &amp; contexto.</p>
      <script>var ignored = 1;</script>
      <p>Segundo &#34;di&#225;logo&#34; limpo.</p>
      <p>   </p>
    </article>
    <footer><p>Footer noise</p></footer>
  </body>
</html>
`

describe('NovelManiaProvider', () => {
  test('declares contentFormat text, filters adult hits, paginates chapters and extracts article paragraphs', async () => {
    const { fetchImpl } = createMockFetch([
      {
        match: '/api/novels?q=',
        reply: () => Response.json(SEARCH_JSON),
      },
      {
        match: '/api/novels/86-oitenta-e-seis/chapters?page=1',
        reply: () => Response.json(CHAPTERS_PAGE_1),
      },
      {
        match: '/api/novels/86-oitenta-e-seis/chapters?page=2',
        reply: () => Response.json(CHAPTERS_PAGE_2),
      },
      {
        match: '/novels/86-oitenta-e-seis/capitulos/volume-1-capitulo-1',
        reply: () => new Response(CHAPTER_HTML),
      },
    ])

    const provider = new NovelManiaProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(provider.id).toBe(NOVELMANIA_ID)
    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['pt-BR'])

    // Adult entry skipped when isAdult is false
    expect(
      await provider.search({ malId: 99, titles: ['Adult Entry'] })
    ).toBeUndefined()

    const hit = await provider.search({
      malId: 104039,
      type: 'light_novel',
      titles: ['86: Eighty Six'],
    })
    expect(hit).toEqual({
      ref: '86-oitenta-e-seis',
      title: '86: Eighty Six',
    })

    const chapters = await provider.listChapters(hit!, ['pt-BR'])
    expect(chapters).toHaveLength(21)
    expect(chapters[0]).toEqual({
      language: 'pt-BR',
      number: '1',
      ref: '86-oitenta-e-seis:volume-1-capitulo-1',
      title: 'Capítulo 1: Teste',
    })
    expect(chapters[20]?.number).toBe('21')

    const pages = await provider.getPages(
      '86-oitenta-e-seis:volume-1-capitulo-1'
    )
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: [
        'Primeiro par&aacute;grafo & contexto.',
        'Segundo "diálogo" limpo.',
      ],
    })
  })

  test('rejects invalid refs, non-pt-BR languages and degrades cleanly on HTTP 500', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new NovelManiaProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(
      await provider.search({ malId: 1, titles: ['Test'] })
    ).toBeUndefined()
    expect(
      await provider.listChapters(
        { ref: '../escape', title: 'Bad' },
        ['pt-BR']
      )
    ).toEqual([])
    expect(
      await provider.listChapters(
        { ref: '86-oitenta-e-seis', title: '86' },
        ['en']
      )
    ).toEqual([])
    expect(await provider.getPages('invalid-ref')).toBeUndefined()
    expect(await provider.getPages('a:b')).toBeUndefined()
  })
})
