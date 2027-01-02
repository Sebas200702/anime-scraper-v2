import { describe, expect, it } from 'bun:test'
import {
  parseBakaInUaChapters,
  parseBakaInUaSearchHits,
  parseBakaInUaText,
} from '../src/libs/manga-providers/bakainua-parsers.js'
import {
  parseKakuyomuChapters,
  parseKakuyomuSearchHits,
  parseKakuyomuText,
} from '../src/libs/manga-providers/kakuyomu-parsers.js'
import {
  parseQuanbenChapters,
  parseQuanbenSearchHits,
  parseQuanbenText,
} from '../src/libs/manga-providers/quanben-parsers.js'
import { parseRanobeLibText } from '../src/libs/manga-providers/ranobelib-parsers.js'
import {
  parseRewayatClubChapters,
  parseRewayatClubSearchHits,
  parseRewayatClubText,
} from '../src/libs/manga-providers/rewayatclub-parsers.js'

describe('rewayatclub parsers', () => {
  it('parses search hits with English and Arabic titles', () => {
    const hits = parseRewayatClubSearchHits({
      results: [
        { slug: 'overlord', english: 'Overlord', arabic: 'اوفرلورد' },
        { slug: 'solo-only-ar', arabic: 'رواية عربية' },
        { slug: 'bad slug!', english: 'Invalid' },
      ],
    })
    expect(hits).toEqual([
      { ref: 'overlord', title: 'Overlord', altTitles: ['اوفرلورد'] },
      { ref: 'solo-only-ar', title: 'رواية عربية' },
    ])
  })

  it('filters announcement pseudo-chapters >= 9000', () => {
    const chapters = parseRewayatClubChapters(
      {
        results: [
          { number: 999999, title: 'مهم جدا' },
          { number: 9999, title: 'Notice' },
          { number: 12, title: 'الفصل 12' },
        ],
      },
      'overlord'
    )
    expect(chapters).toEqual([
      { ref: 'overlord:12', number: '12', title: 'الفصل 12' },
    ])
  })

  it('flattens nested string[][] content into clean Arabic paragraphs', () => {
    const text = parseRewayatClubText({
      content: [
        ['<p>\nالخاتمة\n', '\n<p>\nفقرة ثانية\n'],
        ['<p>فقرة ثالثة</p>', ','],
      ],
    })
    expect(text).toEqual(['الخاتمة', 'فقرة ثانية', 'فقرة ثالثة'])
  })
})

describe('kakuyomu parsers', () => {
  it('parses search hits and skips numeric stats', () => {
    const hits = parseKakuyomuSearchHits(
      '<a href="/works/12345">12話</a><a href="/works/67890">転生貴族の物語</a>'
    )
    expect(hits).toEqual([{ ref: '67890', title: '転生貴族の物語' }])
  })

  it('parses episode links sequentially', () => {
    const chapters = parseKakuyomuChapters(
      '<a href="/works/67890/episodes/111">第1話</a><a href="/works/67890/episodes/222">第2話</a>',
      '67890'
    )
    expect(chapters).toEqual([
      { ref: '67890:111', number: '1', title: '第1話' },
      { ref: '67890:222', number: '2', title: '第2話' },
    ])
  })

  it('extracts pN paragraphs and strips furigana', () => {
    const text = parseKakuyomuText(
      '<p id="p1"><ruby>王国<rt>おうこく</rt></ruby>暦747年。</p><p id="p2">第二段落。</p>'
    )
    expect(text).toEqual(['王国暦747年。', '第二段落。'])
  })
})

describe('quanben parsers', () => {
  it('parses search hits, chapters, and #content prose', () => {
    expect(
      parseQuanbenSearchHits('<a href="/n/xuanyuan/">轩辕人生</a>')
    ).toEqual([{ ref: 'xuanyuan', title: '轩辕人生' }])
    expect(
      parseQuanbenChapters(
        '<a href="/n/xuanyuan/1.html">第一章</a><a href="/n/xuanyuan/2.html">第二章</a>',
        'xuanyuan'
      )
    ).toEqual([
      { ref: 'xuanyuan:1', number: '1', title: '第一章' },
      { ref: 'xuanyuan:2', number: '2', title: '第二章' },
    ])
    expect(
      parseQuanbenText(
        '<div id="content"><span id="ad"></span><script>bad()</script><p>第一段</p><p>第二段</p></div>'
      )
    ).toEqual(['第一段', '第二段'])
  })
})

describe('bakainua parsers', () => {
  it('parses search hits, skips nav slugs, extracts chapters and prose', () => {
    expect(
      parseBakaInUaSearchHits(
        '<a href="/fictions/calendar">Calendar</a><a href="/fictions/my-novel-1">Моя новела</a>'
      )
    ).toEqual([{ ref: 'my-novel-1', title: 'Моя новела' }])
    expect(
      parseBakaInUaChapters(
        '<a href="/chapters/my-novel-rozdil-12-0">Розділ 12</a>'
      )
    ).toEqual([
      { ref: '/chapters/my-novel-rozdil-12-0', number: '12', title: 'Розділ 12' },
    ])
    expect(
      parseBakaInUaText(
        '<div class="prose dark:prose-invert max-w-none"><p>Перший абзац.</p><p>Другий абзац.</p></div></article>'
      )
    ).toEqual(['Перший абзац.', 'Другий абзац.'])
  })
})

describe('ranobelib Re:Zero regression', () => {
  it('parses HTML paragraphs with data-paragraph-index', () => {
    expect(
      parseRanobeLibText({
        data: {
          content:
            '<p data-paragraph-index="1">- Дело дрянь.</p><p data-paragraph-index="2">Второй абзац.</p>',
        },
      })
    ).toEqual(['- Дело дрянь.', 'Второй абзац.'])
  })
})
