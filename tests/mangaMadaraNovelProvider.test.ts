import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import {
  MADARA_NOVEL_SITES,
  MadaraNovelProvider,
} from '../src/libs/manga-providers/madara-novel-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const WBNOVEL_SITE = MADARA_NOVEL_SITES.find((s) => s.id === 'wbnovel')!
const TNL_SITE = MADARA_NOVEL_SITES.find((s) => s.id === 'tunovelaligera')!

describe('MadaraNovelProvider', () => {
  test('uses ajax/chapters/ and extracts .reading-content paragraphs', async () => {
    const searchHtml = `
      <div class="c-tabs-item__content">
        <div class="post-title">
          <h3><a href="https://wbnovel.com/nv/i-am-overlord/">I Am Overlord</a></h3>
        </div>
        <div class="post-title">
          <h3><a href="https://evil.example/nv/i-am-overlord/">I Am Overlord</a></h3>
        </div>
      </div>
    `
    const ajaxHtml = `
      <ul>
        <li class="wp-manga-chapter"><a href="https://wbnovel.com/nv/i-am-overlord/chapter-1/">Chapter 1</a></li>
        <li class="wp-manga-chapter"><a href="https://wbnovel.com/nv/i-am-overlord/chapter-2/">Chapter 2</a></li>
      </ul>
    `
    const chHtml = `
      <div class="reading-content">
        <p>First paragraph &amp; text.</p>
        <script>alert(1)</script>
        <p>Second &#34;clean&#34; line.</p>
      </div>
      <div class="nav-links"><p>Ignore nav</p></div>
    `

    const { fetchImpl } = createMockFetch([
      { match: '/?s=', reply: () => new Response(searchHtml) },
      {
        match: '/nv/i-am-overlord/ajax/chapters/',
        reply: () => new Response(ajaxHtml),
      },
      {
        match: '/nv/i-am-overlord/chapter-1/',
        reply: () => new Response(chHtml),
      },
    ])

    const provider = new MadaraNovelProvider(WBNOVEL_SITE, {
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['id'])

    const hit = await provider.search({
      malId: 1,
      type: 'light_novel',
      titles: ['I Am Overlord'],
    })
    expect(hit).toEqual({
      ref: '/nv/i-am-overlord/',
      title: 'I Am Overlord',
    })

    const chapters = await provider.listChapters(hit!, ['id'])
    expect(chapters).toEqual([
      {
        language: 'id',
        number: '1',
        ref: '/nv/i-am-overlord/chapter-1/',
        title: 'Chapter 1',
      },
      {
        language: 'id',
        number: '2',
        ref: '/nv/i-am-overlord/chapter-2/',
        title: 'Chapter 2',
      },
    ])

    const pages = await provider.getPages('/nv/i-am-overlord/chapter-1/')
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: ['First paragraph & text.', 'Second "clean" line.'],
    })
  })

  test('falls back to series page HTML (lcp_catlist) when ajax/chapters/ is empty', async () => {
    const seriesHtml = `
      <ul class="lcp_catlist">
        <li><a href="https://tunovelaligera.com/novelas/silver-overlord/capitulo-1/">Capítulo 1</a></li>
        <li><a href="https://tunovelaligera.com/senor-supremo-de-plata/senor-supremo-de-plata-capitulo-687-puesto/">Señor supremo de plata &#8211; Capítulo 687: Puesto</a></li>
      </ul>
    `
    const { fetchImpl } = createMockFetch([
      {
        match: '/novelas/silver-overlord/ajax/chapters/',
        reply: () => new Response(''),
      },
      {
        match: '/novelas/silver-overlord/',
        reply: () => new Response(seriesHtml),
      },
    ])

    const provider = new MadaraNovelProvider(TNL_SITE, {
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    const chapters = await provider.listChapters(
      { ref: '/novelas/silver-overlord/', title: 'Silver Overlord' },
      ['es']
    )
    expect(chapters).toEqual([
      {
        language: 'es',
        number: '1',
        ref: '/novelas/silver-overlord/capitulo-1/',
        title: 'Capítulo 1',
      },
      {
        language: 'es',
        number: '687',
        ref: '/senor-supremo-de-plata/senor-supremo-de-plata-capitulo-687-puesto/',
        title: 'Señor supremo de plata – Capítulo 687: Puesto',
      },
    ])
  })

  test('rejects invalid paths, mismatched languages and degrades cleanly on HTTP 500', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new MadaraNovelProvider(TNL_SITE, {
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(
      await provider.search({ malId: 1, titles: ['Test'] })
    ).toBeUndefined()
    expect(
      await provider.listChapters({ ref: '../escape', title: 'Bad' }, ['es'])
    ).toEqual([])
    expect(
      await provider.listChapters({ ref: '/novelas/ok/', title: 'Ok' }, ['en'])
    ).toEqual([])
    expect(await provider.getPages('/novelas/../secret')).toBeUndefined()
  })
})
