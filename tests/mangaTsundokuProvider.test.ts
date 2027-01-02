import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { TsundokuProvider } from '../src/libs/manga-providers/tsundoku-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_HTML = `
<div class="listupd">
  <div class="bs">
    <div class="bsx">
      <a href="https://tsundoku.com.br/manga/slime-manga-only/" title="Sobre Quando Reencarnei Como um Slime">
        <div class="limit"><span class="mangalabel">Manga</span></div>
      </a>
    </div>
  </div>
  <div class="bs">
    <div class="bsx">
      <a href="https://tsundoku.com.br/manga/sobre-quando-reencarnei-como-um-slime/" title="Sobre Quando Reencarnei Como um Slime">
        <div class="limit"><span class="novelabel"><i class="fas fa-book"></i> Novel</span></div>
      </a>
    </div>
  </div>
  <div class="bs">
    <div class="bsx">
      <a href="https://evil.example/manga/bad/" title="Bad">
        <div class="limit"><span class="novelabel">Novel</span></div>
      </a>
    </div>
  </div>
</div>
`

const SERIES_HTML = `
<div class="eplister" id="chapterlist">
  <ul>
    <li data-num="Vol. 01 – Cap. 01">
      <a href="https://tsundoku.com.br/slime-vol-01-cap-01/">
        <span class="chapternum">Vol. 01 – Cap. 01</span>
      </a>
    </li>
    <li data-num="Vol. 01 – Cap. 01">
      <a href="https://tsundoku.com.br/slime-vol-01-cap-01/">
        <span class="chapternum">Dup</span>
      </a>
    </li>
    <li data-num="Vol. 01 – Cap. 02.1">
      <a href="https://tsundoku.com.br/slime-vol-01-cap-02-1/">
        <span class="chapternum">Vol. 01 – Cap. 02.1</span>
      </a>
    </li>
    <li data-num="Vol. 01 – Cap. 99">
      <a href="https://evil.example/slime-bad/">
        <span class="chapternum">Vol. 01 – Cap. 99</span>
      </a>
    </li>
  </ul>
</div>
`

const CHAPTER_HTML = `
<div id="readerarea" class="rdminimal novelarea">
  <div class="div_principal">
    <script>alert('ad')</script>
    <style>.ad{display:none}</style>
    <p>&nbsp;</p>
    <p style="text-align: justify;">— O QUÊ?! Como assim, o cavalo negro foi capturado?!</p>
    <p style="text-align: justify;">Ele acreditava &amp; lutava com coragem&#33;</p>
    <p><a href="https://apoia.se/tsundoku"><img src="Apoio_Apoiase.png" alt=""></a></p>
    <p>Apoie a Tsundoku Traduções!</p>
  </div>
</div>
<div class="chnav cbot"><p>Next</p></div>
`

describe('TsundokuProvider', () => {
  test('declares contentFormat text, filters search strictly to novelabel entries, and extracts clean PT-BR paragraphs', async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        match: '/?s=',
        reply: () =>
          new Response(SEARCH_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/manga/sobre-quando-reencarnei-como-um-slime/',
        reply: () =>
          new Response(SERIES_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
      {
        match: '/slime-vol-01-cap-01/',
        reply: () =>
          new Response(CHAPTER_HTML, {
            headers: { 'content-type': 'text/html' },
          }),
      },
    ])

    const provider = new TsundokuProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.id).toBe('tsundoku')
    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['pt-BR'])

    const hit = await provider.search({
      malId: 4004,
      type: 'light_novel',
      titles: ['Sobre Quando Reencarnei Como um Slime'],
    })
    expect(hit).toEqual({
      ref: '/manga/sobre-quando-reencarnei-como-um-slime/',
      title: 'Sobre Quando Reencarnei Como um Slime',
    })
    expect(calls[0]?.url).toContain('https://tsundoku.com.br/?s=')

    const chapters = await provider.listChapters(
      {
        ref: '/manga/sobre-quando-reencarnei-como-um-slime/',
        title: 'Sobre Quando Reencarnei Como um Slime',
      },
      ['pt-BR']
    )
    expect(chapters).toEqual([
      {
        language: 'pt-BR',
        number: '01.01',
        ref: '/slime-vol-01-cap-01/',
        title: 'Vol. 01 – Cap. 01',
      },
      {
        language: 'pt-BR',
        number: '01.02.1',
        ref: '/slime-vol-01-cap-02-1/',
        title: 'Vol. 01 – Cap. 02.1',
      },
    ])

    const pages = await provider.getPages('/slime-vol-01-cap-01/')
    expect(pages).toEqual({
      format: 'text',
      pages: [],
      text: [
        '— O QUÊ?! Como assim, o cavalo negro foi capturado?!',
        'Ele acreditava & lutava com coragem!',
      ],
    })
  })

  test('rejects invalid paths, ignores non-pt-BR languages, and degrades cleanly when disabled or failing', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { match: '/', reply: () => new Response('fail', { status: 500 }) },
    ])
    const provider = new TsundokuProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(
      await provider.listChapters({ ref: '/manga/../bad/', title: 'Bad' }, [
        'pt-BR',
      ])
    ).toEqual([])
    expect(
      await provider.listChapters(
        {
          ref: '/manga/sobre-quando-reencarnei-como-um-slime/',
          title: 'Slime',
        },
        ['es']
      )
    ).toEqual([])
    expect(await provider.getPages('/manga/slime/')).toBeUndefined()
    expect(
      await provider.getPages('https://evil.example/slime-vol-01-cap-01/')
    ).toBeUndefined()
    expect(calls).toHaveLength(0)

    expect(
      await provider.search({ malId: 1, titles: ['Slime'] })
    ).toBeUndefined()

    const disabled = new TsundokuProvider({
      enabled: false,
      store: createMemoryStore(),
    })
    expect(disabled.languages).toEqual([])
    expect(await disabled.getPages('/slime-vol-01-cap-01/')).toBeUndefined()
  })
})
