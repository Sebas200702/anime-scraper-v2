import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import {
  NovelFullComProvider,
  NovelFullProvider,
} from '../src/libs/manga-providers/novelfull-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_HTML = `
<div class="ul-list1 ul-list1-2 ss-custom rank-list fwn-rank-list">
  <div class="li-row"><h3 class="tit"><a href="/martial-arts-overlord.html" title="Martial Arts Overlord">Martial Arts Overlord</a></h3></div>
  <div class="li-row"><h3 class="tit"><a href="/overlord-of-the-wilderness.html" title="Overlord of the Wilderness">Overlord of the Wilderness</a></h3></div>
  <div class="li-row"><h3 class="tit"><a href="https://evil.example/martial-arts-overlord.html" title="Martial Arts Overlord">Martial Arts Overlord</a></h3></div>
</div>
`

const SERIES_HTML = `
<h1 class="tit">Martial Arts Overlord</h1>
<div class="score" id="novel-score" data-novel-id="4856" data-avg="5.0"></div>
`

const AJAX_CHAPTERS_HTML = `
<select class="form-control chapter_jump fwn-chapter-jump-select">
  <option value="/martial-arts-overlord/chapter-1-sparrow-and-phoenix.html">Chapter 1: Sparrow and Phoenix</option>
  <option value="/martial-arts-overlord/chapter-1-sparrow-and-phoenix.html">Duplicate</option>
  <option value="/martial-arts-overlord/chapter-2-5-interlude.html">Chapter 2.5: Interlude</option>
  <option value="https://evil.example/martial-arts-overlord/chapter-9.html">Bad</option>
</select>
`

const CHAPTER_HTML = `
<div id="chapter-content" class="chapter-c">
  <script>alert('ad')</script>
  <style>.ad{display:none}</style>
  <!-- comment -->
  <p>True Martial Continent &amp; Purple Sun School.</p>
  <div class="chapter_mid"><ins class="pubadx-slot"></ins><p>Ad copy</p></div>
  <p>He woke up&#x2014;surprised&#33;&nbsp;<i>Indeed.</i></p>
  <p>Read latest chapters at NovelFull.net</p>
</div>
<div id="chapter-nav-bot"><p>Next Chapter</p></div>
`

describe('NovelFullProvider', () => {
  test('declares contentFormat text, searches via keyword, fetches ajax chapters, and extracts clean paragraphs', async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        match: '/search?keyword=',
        reply: () =>
          new Response(SEARCH_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/ajax-chapter-option?novelId=4856',
        reply: () =>
          new Response(AJAX_CHAPTERS_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/martial-arts-overlord/chapter-1-sparrow-and-phoenix.html',
        reply: () =>
          new Response(CHAPTER_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/martial-arts-overlord.html',
        reply: () =>
          new Response(SERIES_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
    ])

    const provider = new NovelFullProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.id).toBe('novelfull')
    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['en'])

    const hit = await provider.search({
      malId: 1001,
      type: 'light_novel',
      titles: ['Martial Arts Overlord'],
    })
    expect(hit).toEqual({
      ref: '/martial-arts-overlord.html',
      title: 'Martial Arts Overlord',
    })
    expect(calls[0]?.url).toContain('https://novelfull.net/search?keyword=')

    const chapters = await provider.listChapters(
      { ref: '/martial-arts-overlord.html', title: 'Martial Arts Overlord' },
      ['en']
    )
    expect(chapters).toEqual([
      {
        language: 'en',
        number: '1',
        ref: '/martial-arts-overlord/chapter-1-sparrow-and-phoenix.html',
        title: 'Chapter 1: Sparrow and Phoenix',
      },
      {
        language: 'en',
        number: '2.5',
        ref: '/martial-arts-overlord/chapter-2-5-interlude.html',
        title: 'Chapter 2.5: Interlude',
      },
    ])

    const pages = await provider.getPages(
      '/martial-arts-overlord/chapter-1-sparrow-and-phoenix.html'
    )
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: [
        'True Martial Continent & Purple Sun School.',
        'He woke up—surprised! Indeed.',
      ],
    })
  })

  test('rejects invalid paths, ignores non-en languages, and degrades cleanly when disabled or failing', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { match: '/', reply: () => new Response('fail', { status: 500 }) },
    ])
    const provider = new NovelFullProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(
      await provider.listChapters({ ref: '/../bad.html', title: 'Bad' }, ['en'])
    ).toEqual([])
    expect(
      await provider.listChapters(
        { ref: '/martial-arts-overlord.html', title: 'Martial Arts Overlord' },
        ['es']
      )
    ).toEqual([])
    expect(await provider.getPages('/../../etc/passwd')).toBeUndefined()
    expect(
      await provider.getPages('https://evil.example/a/b.html')
    ).toBeUndefined()
    expect(calls).toHaveLength(0)

    expect(
      await provider.search({ malId: 1, titles: ['Overlord'] })
    ).toBeUndefined()

    const disabled = new NovelFullProvider({
      enabled: false,
      store: createMemoryStore(),
    })
    expect(disabled.languages).toEqual([])
    expect(
      await disabled.getPages('/martial-arts-overlord/chapter-1.html')
    ).toBeUndefined()
  })

  test('NovelFullComProvider targets novelfull.com and matches truyen-title markup', async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        match: 'https://novelfull.com/search?keyword=',
        reply: () =>
          new Response(
            '<h3 class="truyen-title"><a href="/overlord-ln.html" title="Overlord (LN)">Overlord (LN)</a></h3>'
          ),
      },
    ])
    const provider = new NovelFullComProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(provider.id).toBe('novelfullcom')
    const hit = await provider.search({
      malId: 81669,
      type: 'light_novel',
      titles: ['Overlord'],
    })
    expect(hit).toEqual({ ref: '/overlord-ln.html', title: 'Overlord (LN)' })
    expect(calls[0]?.url).toContain('https://novelfull.com/search?keyword=')
  })
})
