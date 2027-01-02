import { describe, expect, test } from 'bun:test'
import { FreeWebNovelProvider } from '../src/libs/manga-providers/freewebnovel-provider.js'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_HTML = `
<div class="ul-list1 ul-list1-2 ss-custom rank-list">
  <div class="li-row">
    <h3 class="tit"><a href="/novel/overlord-the-multiverse" title="Overlord: The Multiverse">Overlord: The Multiverse</a></h3>
  </div>
  <div class="li-row">
    <h3 class="tit"><a href="/novel/overlord-ln-novel" title="Overlord (LN)">Overlord (LN)</a></h3>
  </div>
  <div class="li-row">
    <h3 class="tit"><a href="https://evil.example/novel/overlord" title="Overlord">Overlord</a></h3>
  </div>
</div>
`

const SERIES_PAGE_1 = `
<div class="main" id="indexListPage" data-current-page="1" data-page-size="40" data-total-page="2" data-total-chapters="3">
  <ul id="idData">
    <li><a href="/novel/overlord-ln-novel/chapter-1" title="Chapter 1 - Prologue" class="con">Chapter 1</a></li>
    <li><a href="/novel/overlord-ln-novel/chapter-2" title="Chapter 2" class="con">Chapter 2</a></li>
  </ul>
</div>
`

const SERIES_PAGE_2 = `
<div class="main" id="indexListPage" data-current-page="2" data-page-size="40" data-total-page="2" data-total-chapters="3">
  <ul id="idData">
    <li><a href="/novel/overlord-ln-novel/chapter-2" title="Chapter 2" class="con">Chapter 2</a></li>
    <li><a href="/novel/overlord-ln-novel/chapter-3-5" title="Chapter 3.5 - Side" class="con">Chapter 3.5</a></li>
    <li><a href="https://evil.example/novel/overlord-ln-novel/chapter-9" title="Bad" class="con">Bad</a></li>
  </ul>
</div>
`

const CHAPTER_HTML = `
<div id="article">
  <script>alert('ad')</script>
  <style>.hidden{display:none}</style>
  <!-- comment -->
  <p>Overlord Volume 1 &amp; Prologue</p>
  <div class="reader-ad-skip skiptranslate">
    <div><p>Sponsored ad text</p></div>
  </div>
  <p>However &#x2014; the knight stood frozen&#33;&nbsp;<em>Really.</em></p>
  <p>Read latest chapters at FreeWebNovel.com</p>
</div>
<div id="readerPageNav"><p>Next Chapter</p></div>
`

describe('FreeWebNovelProvider', () => {
  test('declares contentFormat text, searches via POST keyword, paginates chapters, and extracts clean paragraphs', async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        match: '/search',
        reply: () =>
          new Response(SEARCH_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/novel/overlord-ln-novel?page=2',
        reply: () =>
          new Response(SERIES_PAGE_2, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/novel/overlord-ln-novel/chapter-1',
        reply: () =>
          new Response(CHAPTER_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/novel/overlord-ln-novel',
        reply: () =>
          new Response(SERIES_PAGE_1, {
            headers: { 'content-type': 'text/html' },
          }),
      },
    ])

    const provider = new FreeWebNovelProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.id).toBe('freewebnovel')
    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['en'])

    const hit = await provider.search({
      malId: 81669,
      type: 'light_novel',
      year: 2012,
      titles: ['Overlord (LN)'],
    })
    expect(hit).toEqual({
      ref: '/novel/overlord-ln-novel',
      title: 'Overlord (LN)',
    })
    expect(calls[0]?.url).toBe('https://freewebnovel.com/search')
    expect(calls[0]?.headers['content-type']).toBe(
      'application/x-www-form-urlencoded'
    )

    const chapters = await provider.listChapters(
      { ref: '/novel/overlord-ln-novel', title: 'Overlord (LN)' },
      ['en']
    )
    expect(chapters).toEqual([
      {
        language: 'en',
        number: '1',
        ref: '/novel/overlord-ln-novel/chapter-1',
        title: 'Chapter 1 - Prologue',
      },
      {
        language: 'en',
        number: '2',
        ref: '/novel/overlord-ln-novel/chapter-2',
        title: 'Chapter 2',
      },
      {
        language: 'en',
        number: '3.5',
        ref: '/novel/overlord-ln-novel/chapter-3-5',
        title: 'Chapter 3.5 - Side',
      },
    ])

    const pages = await provider.getPages('/novel/overlord-ln-novel/chapter-1')
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: [
        'Overlord Volume 1 & Prologue',
        'However — the knight stood frozen! Really.',
      ],
    })
  })

  test('rejects invalid paths, ignores non-en languages, and degrades cleanly when disabled or failing', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { match: '/', reply: () => new Response('fail', { status: 500 }) },
    ])
    const provider = new FreeWebNovelProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(
      await provider.listChapters(
        { ref: '/novel/../../etc/passwd', title: 'Bad' },
        ['en']
      )
    ).toEqual([])
    expect(
      await provider.listChapters(
        { ref: '/novel/overlord-ln-novel', title: 'Overlord' },
        ['es']
      )
    ).toEqual([])
    expect(await provider.getPages('/novel/overlord/../../bad')).toBeUndefined()
    expect(
      await provider.getPages('https://evil.example/novel/overlord/chapter-1')
    ).toBeUndefined()
    expect(calls).toHaveLength(0)

    expect(
      await provider.search({
        malId: 1,
        type: 'light_novel',
        titles: ['Overlord'],
      })
    ).toBeUndefined()

    const disabled = new FreeWebNovelProvider({
      enabled: false,
      store: createMemoryStore(),
    })
    expect(disabled.languages).toEqual([])
    expect(
      await disabled.getPages('/novel/overlord-ln-novel/chapter-1')
    ).toBeUndefined()
  })
})
