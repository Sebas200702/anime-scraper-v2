import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import {
  SYOSETU_ID,
  SyosetuProvider,
} from '../src/libs/manga-providers/syosetu-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const API_RESPONSE = [
  { allcount: 1 },
  {
    ncode: 'N1234AB',
    title: 'テスト異世界物語',
    general_all_no: 3,
    general_firstup: '2020-05-01 00:00:00',
  },
]

const CHAPTER_HTML = `
<html>
  <body>
    <div class="p-novel__body">
      <p id="L1"><ruby>異世界<rt>いせかい</rt></ruby>の始まり。</p>
      <p id="L2">　</p>
      <p id="L3">二行目の文章 &amp; 台詞。</p>
    </div>
    <div class="p-novel__pager"><p>Pager</p></div>
  </body>
</html>
`

describe('SyosetuProvider', () => {
  test('declares contentFormat text, prefers Japanese titles, generates chapter list and strips ruby furigana', async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        match: 'api.syosetu.com/novelapi/api/',
        reply: () => Response.json(API_RESPONSE),
      },
      {
        match: 'ncode.syosetu.com/n1234ab/1/',
        reply: () => new Response(CHAPTER_HTML),
      },
    ])

    const provider = new SyosetuProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(provider.id).toBe(SYOSETU_ID)
    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['ja'])

    const hit = await provider.search({
      malId: 1,
      type: 'light_novel',
      year: 2020,
      titles: ['Test Isekai Story', 'テスト異世界物語'],
    })
    expect(hit).toEqual({
      ref: 'n1234ab:3',
      title: 'テスト異世界物語',
      year: 2020,
    })
    expect(new URL(calls[0]?.url ?? '').searchParams.get('word')).toBe(
      'テスト異世界物語'
    )

    const chapters = await provider.listChapters(hit!, ['ja'])
    expect(chapters).toEqual([
      { language: 'ja', number: '1', ref: 'n1234ab:1' },
      { language: 'ja', number: '2', ref: 'n1234ab:2' },
      { language: 'ja', number: '3', ref: 'n1234ab:3' },
    ])

    const pages = await provider.getPages('n1234ab:1')
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: ['異世界の始まり。', '二行目の文章 & 台詞。'],
    })
  })

  test('rejects invalid refs, non-ja languages and degrades cleanly on HTTP 500', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new SyosetuProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(
      await provider.search({ malId: 1, titles: ['テスト'] })
    ).toBeUndefined()
    expect(
      await provider.listChapters({ ref: 'invalid', title: 'Bad' }, ['ja'])
    ).toEqual([])
    expect(
      await provider.listChapters({ ref: 'n1234ab:3', title: 'Ok' }, ['en'])
    ).toEqual([])
    expect(await provider.getPages('bad:ref')).toBeUndefined()
  })
})
