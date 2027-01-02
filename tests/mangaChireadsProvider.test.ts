import { describe, expect, test } from 'bun:test'
import { ChireadsProvider } from '../src/libs/manga-providers/chireads-provider.js'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_HTML = `
<ul>
  <li class="refresh-card">
    <article>
      <div class="news-list-img refresh-card-cover">
        <a href="https://chireads.com/category/translatedtales/le-maitre-des-secrets/" aria-label="Le Maître des Secrets">
          <img src="cover.jpg" alt="">
        </a>
      </div>
    </article>
  </li>
  <li class="refresh-card">
    <article>
      <div class="news-list-img refresh-card-cover">
        <a href="https://evil.example/category/translatedtales/bad/" aria-label="Bad"></a>
      </div>
    </article>
  </li>
</ul>
`

const SERIES_HTML = `
<ul class="chapter-list">
  <li><a href="https://chireads.com/translatedtales/le-maitre-des-secrets/chapitre-1-cramoisi/2020/04/27/" title="Chapitre 1 : Cramoisi">Chapitre 1 : Cramoisi</a></li>
  <li><a href="https://chireads.com/translatedtales/le-maitre-des-secrets/chapitre-1-cramoisi/2020/04/27/" title="Dup">Dup</a></li>
  <li><a href="https://chireads.com/translatedtales/le-maitre-des-secrets/chapitre-2-situation/2020/04/27/" title="Chapitre 2 : Situation">Chapitre 2 : Situation</a></li>
  <li><a href="https://evil.example/translatedtales/le-maitre-des-secrets/chapitre-3/2020/04/27/" title="Bad">Bad</a></li>
</ul>
`

const CHAPTER_HTML = `
<div id="content" class="font-color-black3 article-font">
  <script>alert('ad')</script>
  <style>.x{color:red}</style>
  <!-- comment -->
  <p>« Ça fait mal ! Ma tête me fait mal ! »</p>
  <p>Il ne pouvait plus bouger, comme s&#8217;il avait perdu tout contrôle&nbsp;!</p>
  <p>Soutenez le novel sur Tipeee</p>
</div>
<div class="reader-support"><p>Footer</p></div>
`

describe('ChireadsProvider', () => {
  test('declares contentFormat text, searches via ?name=, lists chapters, and extracts clean French paragraphs', async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        match: '/search?name=',
        reply: () =>
          new Response(SEARCH_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/category/translatedtales/le-maitre-des-secrets/',
        reply: () =>
          new Response(SERIES_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match:
          '/translatedtales/le-maitre-des-secrets/chapitre-1-cramoisi/2020/04/27/',
        reply: () =>
          new Response(CHAPTER_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
    ])

    const provider = new ChireadsProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.id).toBe('chireads')
    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['fr'])

    const hit = await provider.search({
      malId: 3003,
      type: 'light_novel',
      titles: ['Le Maître des Secrets'],
    })
    expect(hit).toEqual({
      ref: '/category/translatedtales/le-maitre-des-secrets/',
      title: 'Le Maître des Secrets',
    })
    expect(calls[0]?.url).toContain('https://chireads.com/search?name=')

    const chapters = await provider.listChapters(
      {
        ref: '/category/translatedtales/le-maitre-des-secrets/',
        title: 'Le Maître des Secrets',
      },
      ['fr']
    )
    expect(chapters).toEqual([
      {
        language: 'fr',
        number: '1',
        ref: '/translatedtales/le-maitre-des-secrets/chapitre-1-cramoisi/2020/04/27/',
        title: 'Chapitre 1 : Cramoisi',
      },
      {
        language: 'fr',
        number: '2',
        ref: '/translatedtales/le-maitre-des-secrets/chapitre-2-situation/2020/04/27/',
        title: 'Chapitre 2 : Situation',
      },
    ])

    const pages = await provider.getPages(
      '/translatedtales/le-maitre-des-secrets/chapitre-1-cramoisi/2020/04/27/'
    )
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: [
        '« Ça fait mal ! Ma tête me fait mal ! »',
        'Il ne pouvait plus bouger, comme s’il avait perdu tout contrôle !',
      ],
    })
  })

  test('rejects invalid paths, ignores non-fr languages, and degrades cleanly when disabled or failing', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { match: '/', reply: () => new Response('fail', { status: 500 }) },
    ])
    const provider = new ChireadsProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(
      await provider.listChapters(
        { ref: '/category/translatedtales/../secret/', title: 'Bad' },
        ['fr']
      )
    ).toEqual([])
    expect(
      await provider.listChapters(
        { ref: '/category/translatedtales/le-maitre-des-secrets/', title: 'LMS' },
        ['en']
      )
    ).toEqual([])
    expect(
      await provider.getPages('/translatedtales/../bad/2020/04/27/')
    ).toBeUndefined()
    expect(
      await provider.getPages('https://evil.example/translatedtales/a/b/')
    ).toBeUndefined()
    expect(calls).toHaveLength(0)

    expect(
      await provider.search({ malId: 1, titles: ['Secrets'] })
    ).toBeUndefined()

    const disabled = new ChireadsProvider({
      enabled: false,
      store: createMemoryStore(),
    })
    expect(disabled.languages).toEqual([])
    expect(
      await disabled.getPages(
        '/translatedtales/le-maitre-des-secrets/chapitre-1/2020/04/27/'
      )
    ).toBeUndefined()
  })
})
