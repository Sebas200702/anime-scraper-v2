import { describe, expect, test } from 'bun:test'
import {
  decodeAnimeSamaChapterRef,
  parseAnimeSamaScanPaths,
  parseAnimeSamaSearchHits,
} from '../src/libs/manga-providers/animesama-parsers.js'
import { AnimeSamaProvider } from '../src/libs/manga-providers/animesama-provider.js'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const htmlResponse = (body: string) =>
  new Response(body, { headers: { 'content-type': 'text/html' } })

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  })

describe('AnimeSamaProvider', () => {
  test('searches Scans catalogue, resolves scan titreOeuvre, lists chapters and builds image URLs', async () => {
    const { fetchImpl } = createMockFetch([
      {
        match: '/catalogue/?search=',
        reply: () =>
          htmlResponse(`
            <div class="as-carte as-carte-oeuvre" data-url="/catalogue/anime-only/" data-cat="oeuvre" data-nom="Chainsaw Man Anime Only">
              <div class="as-carte-badges"><span class="as-badge as-badge-anime">Anime</span></div>
            </div>
            <div class="as-carte as-carte-oeuvre" data-url="/catalogue/one-piece/" data-cat="oeuvre" data-nom="One Piece">
              <div class="as-carte-badges"><span class="as-badge as-badge-anime">Anime</span><span class="as-badge as-badge-scan">Scans</span></div>
            </div>
          `),
      },
      {
        match: '/catalogue/one-piece/scan/vf/',
        reply: () =>
          htmlResponse('<h2 id="titreOeuvre">One Piece Couleur</h2>'),
      },
      {
        match: '/catalogue/one-piece/',
        reply: () =>
          htmlResponse(`
            <script>
              /* panneauScan("nom", "scan/vf"); */
              // panneauScan("nom", "url");
              panneauScan("Scans (noir et blanc)", "scan_noir-et-blanc/vf");
              panneauScan("Scans (couleur)", "scan/vf");
            </script>
          `),
      },
      {
        match: '/s2/scans/get_nb_chap_et_img.php?oeuvre=One+Piece+Couleur',
        reply: () => jsonResponse({ '1': 3, '2': 2, bad: 5, '3': 0 }),
      },
    ])
    const provider = new AnimeSamaProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.id).toBe('animesama')
    expect(provider.contentFormat).toBe('images')
    expect(provider.languages).toEqual(['fr'])

    const hit = await provider.search({
      malId: 13,
      year: 1997,
      titles: ['One Piece'],
    })
    expect(hit).toEqual({
      ref: 'one-piece',
      title: 'One Piece',
    })

    const chapters = await provider.listChapters(hit!, ['fr'])
    expect(chapters).toEqual([
      {
        language: 'fr',
        number: '1',
        ref: '1:One%20Piece%20Couleur',
        pageCount: 3,
      },
      {
        language: 'fr',
        number: '2',
        ref: '2:One%20Piece%20Couleur',
        pageCount: 2,
      },
    ])

    const pages = await provider.getPages('1:One%20Piece%20Couleur')
    expect(pages).toEqual({
      pages: [
        { url: 'https://anime-sama.tv/s2/scans/One%20Piece%20Couleur/1/1.jpg' },
        { url: 'https://anime-sama.tv/s2/scans/One%20Piece%20Couleur/1/2.jpg' },
        { url: 'https://anime-sama.tv/s2/scans/One%20Piece%20Couleur/1/3.jpg' },
      ],
      headers: { Referer: 'https://anime-sama.tv/' },
    })
  })

  test('validates paths/refs strictly and degrades cleanly on error or kill switch', async () => {
    expect(decodeAnimeSamaChapterRef('bad')).toBeUndefined()
    expect(decodeAnimeSamaChapterRef('1:..%2Fsecret')).toBeUndefined()
    expect(decodeAnimeSamaChapterRef('1:foo%2Fbar')).toBeUndefined()
    expect(decodeAnimeSamaChapterRef('abc:Chainsaw%20Man')).toBeUndefined()
    expect(
      parseAnimeSamaScanPaths(`
        <script>
          /* panneauScan("nom", "scan/vf"); */
          panneauScan("Evil", "../etc/passwd");
          panneauScan("VF", "scan_special/vf");
          panneauScan("Main", "scan/vf");
        </script>
      `)
    ).toEqual(['scan/vf', 'scan_special/vf'])
    expect(
      parseAnimeSamaSearchHits(
        '<div class="as-carte as-carte-oeuvre" data-url="/catalogue/../evil/" data-nom="Evil"><span class="as-badge-scan"></span></div>'
      )
    ).toEqual([])

    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new AnimeSamaProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(await provider.getPages('1:..%2Fbad')).toBeUndefined()
    expect(
      await provider.listChapters({ ref: '../bad', title: 'X' }, ['fr'])
    ).toEqual([])
    expect(
      await provider.listChapters({ ref: 'x', title: 'X' }, ['en'])
    ).toEqual([])
    expect(await provider.search({ malId: 1, titles: ['X'] })).toBeUndefined()
    expect(
      new AnimeSamaProvider({ enabled: false, store: createMemoryStore() })
        .languages
    ).toEqual([])
  })
})
