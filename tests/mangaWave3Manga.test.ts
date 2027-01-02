import { describe, expect, it } from 'bun:test'
import {
  parseGoMangaChapters,
  parseGoMangaPages,
  parseGoMangaSearchHits,
} from '../src/libs/manga-providers/gomanga-parsers.js'

describe('gomanga parsers (th)', () => {
  it('parses bsx search hits, Thai chapter urls, and ts_reader images', () => {
    expect(
      parseGoMangaSearchHits(
        '<div class="bsx"><a href="https://www.go-mangax.com/solo-farming-tower/" title="Solo Farming In The Tower">x</a></div>'
      )
    ).toEqual([
      { ref: 'solo-farming-tower', title: 'Solo Farming In The Tower' },
    ])
    expect(
      parseGoMangaChapters(
        '<a href="https://www.go-mangax.com/solo-farming-tower-%e0%b8%95%e0%b8%ad%e0%b8%99%e0%b8%97%e0%b8%b5%e0%b9%88-158/">ch</a>',
        'solo-farming-tower'
      )
    ).toEqual([
      {
        ref: '/solo-farming-tower-%e0%b8%95%e0%b8%ad%e0%b8%99%e0%b8%97%e0%b8%b5%e0%b9%88-158/',
        number: '158',
      },
    ])
    expect(
      parseGoMangaPages(
        '<script>ts_reader.run({"sources":[{"images":["https://www.go-mangax.com/wp-content/uploads/1.webp"]}]});</script>'
      )
    ).toEqual(['https://www.go-mangax.com/wp-content/uploads/1.webp'])
  })
})
