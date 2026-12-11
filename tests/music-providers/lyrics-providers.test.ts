import { describe, expect, test } from 'bun:test'
import { LrclibLyricsProvider } from '../../src/libs/music-providers/lrclib-lyrics-provider.js'
import { NeteaseLyricsProvider } from '../../src/libs/music-providers/netease-lyrics-provider.js'
import { UtaNetLyricsProvider } from '../../src/libs/music-providers/utanet-lyrics-provider.js'
import { fakeFetch, html, json } from './fake-fetch.js'
import { lookup } from './fixtures.js'

const lrc = "[00:01.00]I think it's time\n[00:05.50]we blow this scene"

describe('LrclibLyricsProvider', () => {
  const payload = [
    {
      trackName: 'Gurenge',
      artistName: 'LiSA',
      plainLyrics: 'x',
      syncedLyrics: null,
    },
    {
      trackName: 'Tank!',
      artistName: 'Seatbelts',
      plainLyrics: 'plain',
      syncedLyrics: null,
    },
    {
      trackName: 'Tank!',
      artistName: 'Seatbelts',
      plainLyrics: 'plain',
      syncedLyrics: lrc,
    },
  ]

  test('prefers the synced entry among equal title matches', async () => {
    const f = fakeFetch([['lrclib.net/api/search', () => json(payload)]])
    const out = await new LrclibLyricsProvider({
      fetch: f.fetch,
    }).resolveLyrics(lookup())
    expect(out).toMatchObject({ source: 'lrclib', synced: lrc, plain: 'plain' })
    expect(out?.matchScore).toBe(1)
    expect(f.calls[0]?.url).toContain('track_name=Tank')
  })

  test('null when nothing passes the threshold or the entry is instrumental', async () => {
    const f = fakeFetch([['lrclib.net', () => json([payload[0]])]])
    expect(
      await new LrclibLyricsProvider({ fetch: f.fetch }).resolveLyrics(lookup())
    ).toBeNull()
  })

  test('throws on HTTP failure', async () => {
    const f = fakeFetch([['lrclib.net', () => json({}, 500)]])
    await expect(
      new LrclibLyricsProvider({ fetch: f.fetch }).resolveLyrics(lookup())
    ).rejects.toThrow()
  })
})

describe('NeteaseLyricsProvider', () => {
  const search = {
    result: {
      songs: [
        { id: 1, name: 'Gurenge', artists: [{ name: 'LiSA' }] },
        {
          id: 589946,
          name: 'Tank! (TV stretch)',
          artists: [{ name: 'Seatbelts' }],
        },
      ],
    },
  }
  const lyric = {
    lrc: { lyric: lrc },
    tlyric: { lyric: '[00:01.00]translated' },
  }

  test('uses /api/search/get (not /web) then /api/song/lyric; maps translation', async () => {
    const f = fakeFetch([
      ['/api/search/get', () => json(search)],
      ['/api/song/lyric', () => json(lyric)],
    ])
    const out = await new NeteaseLyricsProvider({
      fetch: f.fetch,
    }).resolveLyrics(lookup())
    expect(out).toMatchObject({
      source: 'netease',
      synced: lrc,
      translation: '[00:01.00]translated',
    })
    expect(f.calls[0]?.url).not.toContain('/web')
    expect(f.calls[1]?.url).toContain('id=589946')
  })

  test('untimed lyric text is plain, not synced; empty tlyric gives no translation', async () => {
    const f = fakeFetch([
      ['/api/search/get', () => json(search)],
      [
        '/api/song/lyric',
        () => json({ lrc: { lyric: 'just words' }, tlyric: { lyric: '' } }),
      ],
    ])
    const out = await new NeteaseLyricsProvider({
      fetch: f.fetch,
    }).resolveLyrics(lookup())
    expect(out?.synced).toBeUndefined()
    expect(out?.plain).toBe('just words')
    expect(out?.translation).toBeUndefined()
  })

  test('null when no song reaches the threshold', async () => {
    const f = fakeFetch([
      [
        '/api/search/get',
        () => json({ result: { songs: [search.result.songs[0]] } }),
      ],
    ])
    expect(
      await new NeteaseLyricsProvider({ fetch: f.fetch }).resolveLyrics(
        lookup()
      )
    ).toBeNull()
  })

  test('null when the search has no result block', async () => {
    const f = fakeFetch([['/api/search/get', () => json({ code: 200 })]])
    expect(
      await new NeteaseLyricsProvider({ fetch: f.fetch }).resolveLyrics(
        lookup()
      )
    ).toBeNull()
  })
})

describe('UtaNetLyricsProvider', () => {
  const searchHtml = `<table><tr><td><a href="/song/111/" class="py-2"><span class="fw-bold songlist-title">別の曲</span></a></td><td><a href="/artist/1/">誰か</a></td></tr>
<tr><td><a href="/song/222/" class="py-2"><span class="fw-bold songlist-title">紅蓮華</span></a></td><td><a href="/artist/2/">LiSA</a></td></tr></table>`
  const songHtml =
    '<div id="kashi_area" itemprop="text">強くなれる理由を知った<br />僕を連れて進め<br /><br />二行目</div>'

  test('parses the search table and the kashi_area into plain text; sends a plain Chrome UA', async () => {
    const f = fakeFetch([
      ['/search/', () => html(searchHtml)],
      ['/song/222/', () => html(songHtml)],
    ])
    const out = await new UtaNetLyricsProvider({
      fetch: f.fetch,
    }).resolveLyrics(lookup({ title: '紅蓮華', artists: ['LiSA'] }))
    expect(out).toMatchObject({
      source: 'utanet',
      plain: '強くなれる理由を知った\n僕を連れて進め\n\n二行目',
      matchScore: 1,
    })
    expect(out?.synced).toBeUndefined()
    const headers = new Headers(f.calls[0]?.init?.headers)
    expect(headers.get('user-agent')).toContain('Chrome/124')
    expect(headers.get('user-agent')).not.toContain('KHTML')
  })

  test('null on no match and throws on WAF 403', async () => {
    const none = fakeFetch([['/search/', () => html(searchHtml)]])
    expect(
      await new UtaNetLyricsProvider({ fetch: none.fetch }).resolveLyrics(
        lookup()
      )
    ).toBeNull()
    const waf = fakeFetch([['/search/', () => html('denied', 403)]])
    await expect(
      new UtaNetLyricsProvider({ fetch: waf.fetch }).resolveLyrics(lookup())
    ).rejects.toThrow()
  })
})
