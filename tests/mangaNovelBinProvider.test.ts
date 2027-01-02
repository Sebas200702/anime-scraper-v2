import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import {
  NOVELBIN_ID,
  NovelBinProvider,
} from '../src/libs/manga-providers/novelbin-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_HTML = `
<div class="list">
  <h3 class="novel-title">
    <a href="https://novelbin.com/b/tensei-shitara-slime-datta-ken-ln" title="Tensei Shitara Slime Datta Ken (LN)">Tensei Shitara Slime Datta Ken (LN)</a>
  </h3>
  <h3 class="novel-title">
    <a href="https://novelbin.com/b/im-already-a-god" title="I&#x27;m Already a God">I'm Already a God</a>
  </h3>
</div>
`

const ARCHIVE_HTML = `
<ul class="list-chapter">
  <li><a href="https://novelbin.com/b/tensei-shitara-slime-datta-ken-ln/chapter-1-first" title="Chapter 1 - First Contact"><span class="chapter-text">Chapter 1</span></a></li>
  <li><a href="https://novelbin.com/b/tensei-shitara-slime-datta-ken-ln/chapter-2-second" title="Chapter 2 - Second"><span class="chapter-text">Chapter 2</span></a></li>
  <li><a href="https://novelbin.com/b/other-novel/chapter-1" title="Chapter 1"><span class="chapter-text">Other</span></a></li>
</ul>
`

const CHAPTER_HTML = `
<html>
  <body>
    <div id="chr-content">
      <p>First paragraph of Slime.</p>
      <script>var ad = 1;</script>
      <p>Visit NovelBin for more chapters.</p>
      <p>Second &#34;clean&#34; paragraph &amp; more.</p>
    </div>
    <div class="chr-nav"><p>Navigation text</p></div>
  </body>
</html>
`

describe('NovelBinProvider', () => {
  test('declares contentFormat text, matches LN suffix, fetches ajax archive and extracts clean paragraphs', async () => {
    const { fetchImpl } = createMockFetch([
      {
        match: '/search?keyword=',
        reply: () => new Response(SEARCH_HTML),
      },
      {
        match: '/ajax/chapter-archive?novelId=tensei-shitara-slime-datta-ken-ln',
        reply: () => new Response(ARCHIVE_HTML),
      },
      {
        match: '/b/tensei-shitara-slime-datta-ken-ln/chapter-1-first',
        reply: () => new Response(CHAPTER_HTML),
      },
    ])

    const provider = new NovelBinProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(provider.id).toBe(NOVELBIN_ID)
    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['en'])

    const hit = await provider.search({
      malId: 87610,
      type: 'light_novel',
      titles: ['Tensei shitara Slime Datta Ken'],
    })
    expect(hit).toEqual({
      ref: 'tensei-shitara-slime-datta-ken-ln',
      title: 'Tensei Shitara Slime Datta Ken (LN)',
    })

    const chapters = await provider.listChapters(hit!, ['en'])
    expect(chapters).toEqual([
      {
        language: 'en',
        number: '1',
        ref: 'tensei-shitara-slime-datta-ken-ln:chapter-1-first',
        title: 'Chapter 1 - First Contact',
      },
      {
        language: 'en',
        number: '2',
        ref: 'tensei-shitara-slime-datta-ken-ln:chapter-2-second',
        title: 'Chapter 2 - Second',
      },
    ])

    const pages = await provider.getPages(
      'tensei-shitara-slime-datta-ken-ln:chapter-1-first'
    )
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: [
        'First paragraph of Slime.',
        'Second "clean" paragraph & more.',
      ],
    })
  })

  test('rejects invalid refs, non-en languages and degrades cleanly on HTTP 500', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new NovelBinProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(
      await provider.search({ malId: 1, titles: ['Test'] })
    ).toBeUndefined()
    expect(
      await provider.listChapters({ ref: '../bad', title: 'Bad' }, ['en'])
    ).toEqual([])
    expect(
      await provider.listChapters({ ref: 'valid-slug', title: 'Valid' }, ['es'])
    ).toEqual([])
    expect(await provider.getPages('bad-ref')).toBeUndefined()
  })
})
