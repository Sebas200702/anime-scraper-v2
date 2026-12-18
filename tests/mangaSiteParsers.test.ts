import { describe, expect, test } from 'bun:test'
import {
  parseChapters as katanaChapters,
  parseSearchHits as katanaHits,
} from '../src/libs/manga-providers/mangakatana-parsers.js'
import {
  parseChapters as pillChapters,
  parseSearchHits as pillHits,
} from '../src/libs/manga-providers/mangapill-parsers.js'
import { readFixture } from './fixtures/manga-shared/mock-fetch.js'

const fx = (name: string) => readFixture('manga-sites', name)

describe('MangaPill parsers (live HTML)', () => {
  test('chapter anchors with class before href are found', async () => {
    const chapters = pillChapters(await fx('pill-series-live.html'))
    expect(chapters.length).toBe(9)
    expect(chapters[0]).toEqual({
      path: '/chapters/2-11202000/one-piece-chapter-1202',
      number: '1202',
    })
  })

  test('href-first anchors still parse', () => {
    const html = '<a href="/chapters/1-10001000/x-chapter-1" title="c">1</a>'
    expect(pillChapters(html)).toEqual([
      { path: '/chapters/1-10001000/x-chapter-1', number: '1' },
    ])
  })

  test('search hits tolerate attribute order', () => {
    const html =
      '<a class="mb-2" href="/manga/2/one-piece"><div class="t">One Piece</div></a>'
    expect(pillHits(html)).toEqual([
      { ref: '/manga/2/one-piece', title: 'One Piece' },
    ])
  })
})

describe('MangaKatana parsers (live HTML)', () => {
  test('search hits tolerate newline and target attribute', async () => {
    const hits = katanaHits(await fx('katana-search-live.html'))
    expect(hits[0]).toEqual({ ref: '/manga/one-piece.49', title: 'One Piece' })
    expect(hits.length).toBe(2)
  })

  test('old single-line search markup still parses', () => {
    const html =
      '<h3 class="title"><a href="https://mangakatana.com/manga/a.1">A</a>'
    expect(katanaHits(html)).toEqual([{ ref: '/manga/a.1', title: 'A' }])
  })

  test('chapter links tolerate whitespace and extra attributes', () => {
    const html =
      '<div class="chapter">\n <a target="_blank" href="https://mangakatana.com/manga/a.1/c2">Chapter 2: X</a></div>'
    expect(katanaChapters(html, '/manga/a.1')).toEqual([
      { path: '/manga/a.1/c2', number: '2', title: 'X' },
    ])
  })
})
