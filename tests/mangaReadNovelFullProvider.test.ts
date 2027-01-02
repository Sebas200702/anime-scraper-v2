import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { ReadNovelFullProvider } from '../src/libs/manga-providers/readnovelfull-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_HTML = `
<div class="list list-novel col-xs-12">
  <div class="row">
    <h3 class="novel-title"><a href="/vampire-overlord-system-in-the-apocalypse.html" title="Vampire Overlord System in the Apocalypse">Vampire Overlord System in the Apocalypse</a></h3>
  </div>
  <div class="row">
    <h3 class="novel-title"><a href="https://evil.example/vampire-overlord.html" title="Bad">Bad</a></h3>
  </div>
</div>
`

const SERIES_HTML = `
<div id="rating" data-novel-id="2913"></div>
`

const AJAX_CHAPTERS_HTML = `
<ul class="list-chapter">
  <li><a href="/vampire-overlord-system-in-the-apocalypse/chapter-1-i-will-change-my-fate.html" title="Chapter 1 - I Will Change My Fate!"><span class="nchr-text">Chapter 1</span></a></li>
  <li><a href="/vampire-overlord-system-in-the-apocalypse/chapter-1-i-will-change-my-fate.html" title="Dup"><span class="nchr-text">Dup</span></a></li>
  <li><a href="/vampire-overlord-system-in-the-apocalypse/chapter-2-5-extra.html" title="Chapter 2.5 - Extra"><span class="nchr-text">Chapter 2.5</span></a></li>
  <li><a href="https://evil.example/bad/chapter-3.html" title="Bad"><span class="nchr-text">Bad</span></a></li>
</ul>
`

const CHAPTER_HTML = `
<div id="chr-content" class="chr-c">
  <script>alert('ad')</script>
  <style>.hidden{display:none}</style>
  <!-- comment -->
  <p> ----- </p>
  <p>A young man darts through the corridors &amp; breathes heavily.</p>
  <div class="ads"><p>Sponsored banner</p></div>
  <p>&#x201C;Embrace this power&#x21;&#x201D;&nbsp;<em>Noah smiled.</em></p>
  <p>Read latest chapters at ReadNovelFull.com</p>
</div>
<hr class="chr-end">
<div class="chr-nav" id="chr-nav-bottom"><p>Footer</p></div>
`

describe('ReadNovelFullProvider', () => {
  test('declares contentFormat text, searches via novel-list/search, fetches chapter-archive, and extracts clean paragraphs', async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        match: '/novel-list/search?keyword=',
        reply: () =>
          new Response(SEARCH_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/ajax/chapter-archive?novelId=2913',
        reply: () =>
          new Response(AJAX_CHAPTERS_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match:
          '/vampire-overlord-system-in-the-apocalypse/chapter-1-i-will-change-my-fate.html',
        reply: () =>
          new Response(CHAPTER_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/vampire-overlord-system-in-the-apocalypse.html',
        reply: () =>
          new Response(SERIES_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
    ])

    const provider = new ReadNovelFullProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.id).toBe('readnovelfull')
    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['en'])

    const hit = await provider.search({
      malId: 2002,
      type: 'light_novel',
      titles: ['Vampire Overlord System in the Apocalypse'],
    })
    expect(hit).toEqual({
      ref: '/vampire-overlord-system-in-the-apocalypse.html',
      title: 'Vampire Overlord System in the Apocalypse',
    })
    expect(calls[0]?.url).toContain(
      'https://readnovelfull.com/novel-list/search?keyword='
    )

    const chapters = await provider.listChapters(
      {
        ref: '/vampire-overlord-system-in-the-apocalypse.html',
        title: 'Vampire Overlord System in the Apocalypse',
      },
      ['en']
    )
    expect(chapters).toEqual([
      {
        language: 'en',
        number: '1',
        ref: '/vampire-overlord-system-in-the-apocalypse/chapter-1-i-will-change-my-fate.html',
        title: 'Chapter 1 - I Will Change My Fate!',
      },
      {
        language: 'en',
        number: '2.5',
        ref: '/vampire-overlord-system-in-the-apocalypse/chapter-2-5-extra.html',
        title: 'Chapter 2.5 - Extra',
      },
    ])

    const pages = await provider.getPages(
      '/vampire-overlord-system-in-the-apocalypse/chapter-1-i-will-change-my-fate.html'
    )
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: [
        'A young man darts through the corridors & breathes heavily.',
        '“Embrace this power!” Noah smiled.',
      ],
    })
  })

  test('rejects invalid paths, ignores non-en languages, and degrades cleanly when disabled or failing', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { match: '/', reply: () => new Response('fail', { status: 500 }) },
    ])
    const provider = new ReadNovelFullProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(
      await provider.listChapters({ ref: '/../../bad.html', title: 'Bad' }, [
        'en',
      ])
    ).toEqual([])
    expect(
      await provider.listChapters(
        { ref: '/vampire-overlord-system-in-the-apocalypse.html', title: 'VO' },
        ['fr']
      )
    ).toEqual([])
    expect(await provider.getPages('/a/../b.html')).toBeUndefined()
    expect(
      await provider.getPages('https://evil.example/a/b.html')
    ).toBeUndefined()
    expect(calls).toHaveLength(0)

    expect(
      await provider.search({ malId: 1, titles: ['Overlord'] })
    ).toBeUndefined()

    const disabled = new ReadNovelFullProvider({
      enabled: false,
      store: createMemoryStore(),
    })
    expect(disabled.languages).toEqual([])
    expect(
      await disabled.getPages('/vampire-overlord/chapter-1.html')
    ).toBeUndefined()
  })
})
