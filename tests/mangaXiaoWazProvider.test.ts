import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import {
  XIAOWAZ_ID,
  XiaoWazProvider,
} from '../src/libs/manga-providers/xiaowaz-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_HTML = `
<main>
  <a href="https://xiaowaz.fr/series-en-cours/a-monster-who-levels-up/">A Monster Who Levels Up</a>
</main>
`

const SERIES_HTML = `
<div class="entry-content">
  <a href="https://xiaowaz.fr/articles/category/general/">General</a>
  <a href="https://xiaowaz.fr/articles/mwlu-chapitre-1/">Chapitre 1</a>
  <a href="https://xiaowaz.fr/articles/mwlu-chapitre-2/">Chapitre 2</a>
</div>
`

const CHAPTER_HTML = `
<div class="entry-content">
  <p>Premier paragraphe &amp; texte.</p>
  <script>console.log('x')</script>
  <p>Deuxième &#34;ligne&#34;.</p>
</div>
<div class="sharedaddy"><p>Share</p></div>
`

describe('XiaoWazProvider', () => {
  test('declares contentFormat text, parses series/chapters and extracts clean French paragraphs', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/?s=', reply: () => new Response(SEARCH_HTML) },
      {
        match: '/series-en-cours/a-monster-who-levels-up/',
        reply: () => new Response(SERIES_HTML),
      },
      {
        match: '/articles/mwlu-chapitre-1/',
        reply: () => new Response(CHAPTER_HTML),
      },
    ])

    const provider = new XiaoWazProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(provider.id).toBe(XIAOWAZ_ID)
    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['fr'])

    const hit = await provider.search({
      malId: 1,
      type: 'light_novel',
      titles: ['A Monster Who Levels Up'],
    })
    expect(hit).toEqual({
      ref: '/series-en-cours/a-monster-who-levels-up/',
      title: 'A Monster Who Levels Up',
    })

    const chapters = await provider.listChapters(hit!, ['fr'])
    expect(chapters).toEqual([
      {
        language: 'fr',
        number: '1',
        ref: '/articles/mwlu-chapitre-1/',
        title: 'Chapitre 1',
      },
      {
        language: 'fr',
        number: '2',
        ref: '/articles/mwlu-chapitre-2/',
        title: 'Chapitre 2',
      },
    ])

    const pages = await provider.getPages('/articles/mwlu-chapitre-1/')
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: ['Premier paragraphe & texte.', 'Deuxième "ligne".'],
    })
  })

  test('rejects invalid paths, non-fr languages and degrades cleanly on HTTP 500', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new XiaoWazProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(
      await provider.search({ malId: 1, titles: ['Test'] })
    ).toBeUndefined()
    expect(
      await provider.listChapters({ ref: '/bad/', title: 'Bad' }, ['fr'])
    ).toEqual([])
    expect(
      await provider.listChapters(
        { ref: '/series-en-cours/valid/', title: 'Valid' },
        ['en']
      )
    ).toEqual([])
    expect(await provider.getPages('/articles/category/general/')).toBeUndefined()
  })
})
