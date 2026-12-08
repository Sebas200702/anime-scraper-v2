import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { MiruroParseError } from '../src/libs/miruro/miruro-error.js'
import type { MiruroEpisodeInsert } from '../src/libs/miruro/miruro-types.js'
import {
  MIRURO_SEAL_KEY,
  buildMiruroEpisodeRows,
  parseMiruroWatch,
  sealMiruroUrl,
} from '../src/libs/miruro/miruro-watch.js'
import {
  asSeedFailure,
  buildWatchUrl,
  enumerateEpisodeTargets,
  formatSeedFailure,
  parseEpisodeSeedArgs,
} from '../src/scripts/miruroEpisodeSeed.js'

/**
 * Contract of the `/watch` SSR parser (T11, S3/S5), driven entirely by the
 * committed fixture `watch-one-piece-ep1179-sub.html` (owner example URL
 * `https://miruro.tv/watch/o8FU9Se7l1zWPEIo28kel7S1tthb6ldF/one-piece?ep=1179&audio=sub`).
 *
 * Measured contract (docs/miruro-scraping-methodology.md §T4/§T5):
 * - `sourcesData` lives in a deferred chunk: `{episodeNumber, tracks, config, providerOrder}`
 *   where `tracks` is `[{track: 'ssub'|'sub'|'dub', providers: [...]}]`.
 * - Stream URLs in the SSR are RESOLVED provider URLs whose path tokens are NOT
 *   sealed with the static key (verified by unseal test, T5 correction). The
 *   durable sealed token stored in `sealedSrc` is `seal(streamUrl)` with the
 *   static XOR key — the only value anidev's proxy can unseal.
 * - `ssub` = requested audio + soft subs; `sub` = sub-audio plain; `dub` =
 *   dub-audio plain. Subtitles live per provider and differ between providers.
 * - `bun`-style providers carry iframe embeds without streams (config player
 *   "iframe") — parsed and typed, but not stageable as episode_source rows.
 */

const fixtureHtml = readFileSync(
  new URL('./fixtures/miruro/watch-one-piece-ep1179-sub.html', import.meta.url),
  'utf-8'
)

const TOKEN = 'o8FU9Se7l1zWPEIo28kel7S1tthb6ldF'

describe('sealMiruroUrl: static XOR key + unpadded base64url (§T5 measured)', () => {
  test('reproduces the byte-for-byte golden validated against the live proxy in T5', () => {
    expect(sealMiruroUrl('https://strm.cx/')).toBe('zTlM7GtoUrCgk4IJEESVkQ')
  })

  test('is deterministic: same input, same sealed token', () => {
    expect(sealMiruroUrl('https://strm.cx/')).toBe(
      sealMiruroUrl('https://strm.cx/')
    )
    expect(sealMiruroUrl('https://a.example/x.m3u8')).toBe(
      sealMiruroUrl('https://a.example/x.m3u8')
    )
  })

  test('round-trips through the same XOR+base64url transform (test-side inverse)', () => {
    const url =
      'https://echomeadow.glowmoon.top/m/AeTdsS6VjqcQZ7bjbmxO2YOFg8kFqR1qO8R7rAWzj5Gk0HMhM.m3u8'
    const sealed = sealMiruroUrl(url)
    const bytes = Buffer.from(
      sealed.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    )
    const key = Buffer.from(MIRURO_SEAL_KEY, 'hex')
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = bytes[i] ^ key[i % key.length]
    }
    expect(bytes.toString('utf-8')).toBe(url)
  })
})

describe('parseMiruroWatch: committed /watch fixture (no network)', () => {
  const watch = parseMiruroWatch(fixtureHtml, 'sub')

  test('carries the episode number of the page itself (never invented)', () => {
    expect(watch.episodeNumber).toBe(1179)
  })

  test('carries the episode title from the watch episodes payload', () => {
    expect(watch.episodeTitle).toBe('Episode 1179')
  })

  test('carries the SSR providerOrder verbatim', () => {
    expect(watch.providerOrder).toEqual([
      'sun',
      'bee',
      'hop',
      'ally',
      'kiwi',
      'moo',
      'knob',
      'nun',
      'bun',
      'cog',
      'telli',
    ])
  })

  test('has one provider entry per (track, provider): 5 ssub + 1 sub', () => {
    expect(watch.providers).toHaveLength(6)
    const tracks = watch.providers.map((p) => p.track)
    expect(tracks.filter((t) => t === 'ssub')).toHaveLength(5)
    expect(tracks.filter((t) => t === 'sub')).toHaveLength(1)
  })

  test('maps the requested audio: ssub follows the request, sub is literal', () => {
    for (const provider of watch.providers) {
      expect(provider.audio).toBe('sub')
    }
  })

  test('carries provider order as delivered inside each track', () => {
    const ssub = watch.providers.filter((p) => p.track === 'ssub')
    expect(ssub.map((p) => p.provider)).toEqual([
      'sun',
      'bee',
      'hop',
      'knob',
      'bun',
    ])
    expect(ssub.map((p) => p.position)).toEqual([0, 1, 2, 3, 4])
  })

  test('sun (ssub) carries its 4 servers with flat headers', () => {
    const sun = watch.providers.find(
      (p) => p.track === 'ssub' && p.provider === 'sun'
    )
    expect(sun?.servers.map((s) => s.server)).toEqual([
      'icarus-2-1',
      'cf01a14a6b812376ed94490f09b896e586-cloudflare-2',
      'vault-6-direct-2',
      'vault-7-direct-2',
    ])
    // headers live per server, not at provider level
    expect(sun?.servers[0]?.headers).toEqual({
      Origin: 'https://ultracloud.cc',
      Referer: 'https://ultracloud.cc/',
    })
    expect(sun?.servers[1]?.headers).toEqual({
      Origin: 'https://ultracloud.cc',
      Referer: 'https://ultracloud.cc/',
    })
  })

  test('every parsed stream is a non-empty resolved URL with a known format', () => {
    let streams = 0
    for (const provider of watch.providers) {
      for (const server of provider.servers) {
        for (const stream of server.streams) {
          streams += 1
          expect(stream.url.startsWith('https://')).toBe(true)
          expect(stream.format).toBe('hls')
        }
      }
    }
    expect(streams).toBe(13)
  })

  test('iframe-only servers (bun) are typed, not dropped: embed url, no streams', () => {
    const bun = watch.providers.find(
      (p) => p.track === 'ssub' && p.provider === 'bun'
    )
    expect(bun?.servers).toHaveLength(4)
    for (const server of bun?.servers ?? []) {
      expect(server.streams).toHaveLength(0)
      expect(server.embedUrl?.startsWith('https://megaplay.buzz/')).toBe(true)
      expect(server.headers).toBeNull()
    }
  })

  test('bee servers keep their own Referer headers', () => {
    const bee = watch.providers.find(
      (p) => p.track === 'ssub' && p.provider === 'bee'
    )
    expect(bee?.servers.map((s) => s.server)).toEqual([
      'Vidstream-1',
      'HD-2',
      'HD-1',
    ])
    expect(bee?.servers[0]?.headers).toEqual({
      Referer: 'https://megaplay.buzz/',
    })
  })

  test('subtitles are per provider with per-language urls (WEBVTT disguised as .jpeg on sun)', () => {
    const sun = watch.providers.find(
      (p) => p.track === 'ssub' && p.provider === 'sun'
    )
    expect(sun?.subtitles).toHaveLength(4)
    expect(sun?.subtitles[0]).toEqual({
      language: 'en',
      label: 'English',
      url: 'https://echomeadow.glowmoon.top/a/49f17c664335f66a2b8e3a625d58955e14dd7d41b57570d3d508de0355b08c146.jpeg',
      format: 'vtt',
      isDefault: true,
    })
    const languages = sun?.subtitles.map((s) => s.language) ?? []
    expect(languages).toEqual(['en', 'po', 'sp', 'sp'])
    for (const subtitle of sun?.subtitles ?? []) {
      expect(subtitle.url.endsWith('.jpeg')).toBe(true)
    }
  })

  test('knob subtitles are .srt endpoints typed with their SSR format', () => {
    const knob = watch.providers.find(
      (p) => p.track === 'ssub' && p.provider === 'knob'
    )
    expect(knob?.subtitles).toHaveLength(13)
    expect(knob?.subtitles[0]?.url.endsWith('.srt')).toBe(true)
    expect(knob?.subtitles[0]?.format).toBe('vtt')
  })

  test('the fixture carries 26 subtitle entries across providers', () => {
    const total = watch.providers.reduce(
      (sum, p) => sum + p.subtitles.length,
      0
    )
    expect(total).toBe(26)
  })

  test('the hard-sub track (sub) carries servers but no subtitles', () => {
    const sunSub = watch.providers.find(
      (p) => p.track === 'sub' && p.provider === 'sun'
    )
    expect(sunSub?.servers.map((s) => s.server)).toEqual([
      'icarus-1-1',
      'cf01a14a6b812376ed94490f09b896e586-cloudflare-1',
      'vault-6-direct-1',
      'vault-7-direct-1',
    ])
    expect(sunSub?.subtitles).toHaveLength(0)
  })
})

describe('parseMiruroWatch: content-based identification, never chunk order', () => {
  const chunkScript = (id: number, payload: string): string =>
    `<script>__sveltekit_jjd15k.resolve(${id}, () => ${payload})</script>`

  const hydrationPage = (dataPayload: string): string =>
    `<script>kit.start(app, element, { node_ids: [0, 2], data: [{type:"data",data:${dataPayload},uses:{}}], form: null })</script>`

  const sourcesData = String.raw`[{episodeNumber:42,tracks:[{track:'ssub',providers:[{provider:'sun',skipTimes:[],servers:[{server:'s-1',headers:{Referer:'https://r.example/'},embed:null,streams:[{url:'https://stream.example/m/tok-1.m3u8',format:'hls',quality:null,resolution:null,codec:null,embed:null}]}],subtitles:[{language:'en',label:'English',file:'https://sub.example/a/x.jpeg',format:'vtt',default:true}],thumbnails:null,downloads:[]}]}],config:{},providerOrder:['sun']}]`

  const episodesData = String.raw`[{episodes:[{id:'1',number:41,title:'Forty one',image:null,airDate:null,duration:null,description:null},{id:'2',number:42,title:'Forty two',image:null,airDate:null,duration:null,description:null}]}]`

  test('parses when sourcesData arrives after the episodes chunk (reversed order)', () => {
    const html = `${chunkScript(9, episodesData)}${chunkScript(2, sourcesData)}`
    const watch = parseMiruroWatch(html, 'sub')
    expect(watch.episodeNumber).toBe(42)
    expect(watch.episodeTitle).toBe('Forty two')
    expect(watch.providers).toHaveLength(1)
    expect(watch.providers[0]?.servers[0]?.streams[0]?.url).toBe(
      'https://stream.example/m/tok-1.m3u8'
    )
  })

  test('parses sourcesData delivered inline (kit.start payload), not as a chunk', () => {
    const detail = String.raw`{detail:{anilistId:21,episodesData:{defer:4},sourcesData:{defer:5}}}`
    const html = hydrationPage(detail) + chunkScript(5, sourcesData)
    const watch = parseMiruroWatch(html, 'dub')
    expect(watch.episodeNumber).toBe(42)
    expect(watch.providers[0]?.audio).toBe('dub')
  })

  test('ssub maps to the requested audio (dub request → dub rows)', () => {
    const watch = parseMiruroWatch(chunkScript(5, sourcesData), 'dub')
    expect(watch.providers[0]?.audio).toBe('dub')
  })
})

describe('parseMiruroWatch: failure modes are typed, never silent (S7)', () => {
  const chunkScript = (id: number, payload: string): string =>
    `<script>__sveltekit_jjd15k.resolve(${id}, () => ${payload})</script>`

  test('HTML without sourcesData → MiruroParseError', () => {
    expect(() =>
      parseMiruroWatch('<html><body>nothing here</body></html>', 'sub')
    ).toThrow(MiruroParseError)
  })

  test('two sourcesData-shaped payloads → ambiguous data error', () => {
    const sources = String.raw`[{episodeNumber:1,tracks:[],providerOrder:[]}]`
    expect(() =>
      parseMiruroWatch(chunkScript(5, sources) + chunkScript(6, sources), 'sub')
    ).toThrow(/ambiguous/)
  })

  test('sourcesData with empty tracks → zero providers error', () => {
    const empty = String.raw`[{episodeNumber:1,tracks:[],providerOrder:['sun']}]`
    expect(() => parseMiruroWatch(chunkScript(5, empty), 'sub')).toThrow(
      /0 providers/
    )
  })

  test('providers with no servers at all → zero servers error', () => {
    const noServers = String.raw`[{episodeNumber:1,tracks:[{track:'ssub',providers:[{provider:'sun',servers:[],subtitles:[]}]}],providerOrder:['sun']}]`
    expect(() => parseMiruroWatch(chunkScript(5, noServers), 'sub')).toThrow(
      /0 servers/
    )
  })

  test('a stream entry without its url → error naming the server (missing sealed token)', () => {
    const missing = String.raw`[{episodeNumber:1,tracks:[{track:'ssub',providers:[{provider:'sun',servers:[{server:'s-1',headers:null,embed:null,streams:[{url:null,format:'hls',quality:null}]}],subtitles:[]}]}],providerOrder:['sun']}]`
    expect(() => parseMiruroWatch(chunkScript(5, missing), 'sub')).toThrow(
      /s-1/
    )
  })

  test('a server with neither streams nor embed → error', () => {
    const neither = String.raw`[{episodeNumber:1,tracks:[{track:'ssub',providers:[{provider:'sun',servers:[{server:'s-1',headers:null,embed:null,streams:[]}],subtitles:[]}]}],providerOrder:['sun']}]`
    expect(() => parseMiruroWatch(chunkScript(5, neither), 'sub')).toThrow(
      /neither streams nor an embed/
    )
  })

  test('unknown track name → error', () => {
    const weird = String.raw`[{episodeNumber:1,tracks:[{track:'cc',providers:[{provider:'sun',servers:[{server:'s-1',headers:null,embed:null,streams:[{url:'https://x.example/a.m3u8',format:'hls',quality:null}]}],subtitles:[]}]}],providerOrder:['sun']}]`
    expect(() => parseMiruroWatch(chunkScript(5, weird), 'sub')).toThrow(
      /unknown watch track/
    )
  })

  test('unknown stream format → error (anidev enum is hls|mp4|webm)', () => {
    const mp3 = String.raw`[{episodeNumber:1,tracks:[{track:'ssub',providers:[{provider:'sun',servers:[{server:'s-1',headers:null,embed:null,streams:[{url:'https://x.example/a.mp3',format:'mp3',quality:null}]}],subtitles:[]}]}],providerOrder:['sun']}]`
    expect(() => parseMiruroWatch(chunkScript(5, mp3), 'sub')).toThrow(/mp3/)
  })

  test('sourcesData without a numeric episodeNumber → error', () => {
    const noEp = String.raw`[{tracks:[{track:'ssub',providers:[{provider:'sun',servers:[{server:'s-1',headers:null,embed:null,streams:[{url:'https://x.example/a.m3u8',format:'hls',quality:null}]}],subtitles:[]}]}],providerOrder:['sun']}]`
    expect(() => parseMiruroWatch(chunkScript(5, noEp), 'sub')).toThrow(
      /episodeNumber/
    )
  })

  test('a subtitle without language or file → error', () => {
    const badSub = String.raw`[{episodeNumber:1,tracks:[{track:'ssub',providers:[{provider:'sun',servers:[{server:'s-1',headers:null,embed:null,streams:[{url:'https://x.example/a.m3u8',format:'hls',quality:null}]}],subtitles:[{language:null,label:'X',file:null,format:'vtt',default:false}]}]}],providerOrder:['sun']}]`
    expect(() => parseMiruroWatch(chunkScript(5, badSub), 'sub')).toThrow(
      /subtitle/
    )
  })

  test('invalid requested audio → error before touching the page', () => {
    expect(() =>
      parseMiruroWatch(
        chunkScript(
          5,
          String.raw`[{episodeNumber:1,tracks:[],providerOrder:[]}]`
        ),
        'raw' as never
      )
    ).toThrow(/audio/)
  })

  test('never evaluates page code: executable payload fails as a parse error (anti-eval probe)', () => {
    const evil = String.raw`__sveltekit_jjd15k.resolve(5, () => (function(){globalThis.__pwned=true;return [{episodeNumber:1,tracks:[],providerOrder:[]}]}(1)))`
    expect(() => parseMiruroWatch(`<script>${evil}</script>`, 'sub')).toThrow(
      MiruroParseError
    )
    expect(globalThis).not.toHaveProperty('__pwned')
  })
})

describe('buildMiruroEpisodeRows: parse → staging rows (sealedSrc = seal(streamUrl))', () => {
  const watch = parseMiruroWatch(fixtureHtml, 'sub')
  const fetchedAt = new Date('2026-12-08T12:00:00Z')
  const built = buildMiruroEpisodeRows(watch, TOKEN, fetchedAt)

  test('stages exactly the 13 stream-bearing servers (bun embed-only servers are not staged)', () => {
    expect(built.rows).toHaveLength(13)
    expect(built.subs).toHaveLength(26)
  })

  test('every row mirrors the anidev episode_source columns', () => {
    const row = built.rows[0]
    expect(row?.token).toBe(TOKEN)
    expect(row?.episodeNumber).toBe(1179)
    expect(row?.audio).toBe('sub')
    expect(row?.provider).toBe('sun')
    expect(row?.serverName).toBe('icarus-2-1')
    expect(row?.format).toBe('hls')
    expect(row?.quality).toBeNull()
    expect(row?.headers).toEqual({
      Origin: 'https://ultracloud.cc',
      Referer: 'https://ultracloud.cc/',
    })
    expect(row?.priority).toBe(100)
    expect(row?.fetchedAt).toBe(fetchedAt)
  })

  test('sealedSrc is the durable seal of the resolved stream url, stored as-is', () => {
    for (const row of built.rows) {
      expect(typeof row?.sealedSrc).toBe('string')
      expect(row?.sealedSrc.length).toBeGreaterThan(20)
    }
    // Round-trip through the test-side inverse: unseal(seal(url)) === url.
    const row = built.rows[0]
    const bytes = Buffer.from(
      (row?.sealedSrc ?? '').replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    )
    const key = Buffer.from(MIRURO_SEAL_KEY, 'hex')
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = bytes[i] ^ key[i % key.length]
    }
    expect(bytes.toString('utf-8')).toBe(
      'https://echomeadow.glowmoon.top/m/AeTdsS6VjqcQZ7bjbmxO2YOFg8kFqR1qO8R7rAWzj5Gk0HMhM7hLQtiWQAHvvAW-aXnXmhtmAoNlPvGX153xzKSD0yktQLoXR6IXxrRWLTl8_pugvX9_t3T-_obhyGsopbyx8vgSiVAo9mnCpdjule7im-_Y4M2hzgFZT2Sza4SAaK5B7_b_8Uxo1zewY9JitlOl6lzDELx4TxJlxF1Ggk1Jmba4ue2xcFUB6gtw_K5CdhjEyoRSEwPxT54KzVrfKpMPfl85GlfrMGGk_79FDKJYDd2EfBO6nLzdvju7Myu0LxdrHfmuL05MtrBM73XydhxMRd9BKSGcMg.m3u8'
    )
  })

  test('hop stages its Referer header verbatim; headers come from the server level', () => {
    const hop = built.rows.filter((row) => row.provider === 'hop')
    expect(hop).toHaveLength(1)
    expect(hop[0]?.serverName).toBe('Vid')
    expect(hop[0]?.headers).toEqual({ Referer: 'https://krussdomi.com/' })
  })

  test('subtitle rows carry the per-provider language files verbatim', () => {
    const sun = built.subs.filter((row) => row.provider === 'sun')
    expect(sun).toHaveLength(4)
    expect(sun[0]).toEqual({
      token: TOKEN,
      episodeNumber: 1179,
      provider: 'sun',
      language: 'en',
      src: 'https://echomeadow.glowmoon.top/a/49f17c664335f66a2b8e3a625d58955e14dd7d41b57570d3d508de0355b08c146.jpeg',
      fetchedAt,
    })
    const knob = built.subs.filter((row) => row.provider === 'knob')
    expect(knob).toHaveLength(13)
    expect(knob[0]?.src.endsWith('.srt')).toBe(true)
  })

  test('dedupes variant collisions by staging key, first occurrence wins (never silent)', () => {
    // Dub-shaped page: the same bee server appears in both ssub and dub tracks
    // with different stream tokens (measured on the live ep-1100 dub page).
    const chunkScript = (id: number, payload: string): string =>
      `<script>__sveltekit_jjd15k.resolve(${id}, () => ${payload})</script>`
    const dubShaped = String.raw`[{episodeNumber:7,tracks:[
      {track:'ssub',providers:[{provider:'bee',servers:[{server:'Vidstream-1',headers:null,embed:null,streams:[{url:'https://ssub.example/1.m3u8',format:'hls',quality:null}]}],subtitles:[]}]},
      {track:'dub',providers:[{provider:'bee',servers:[{server:'Vidstream-1',headers:null,embed:null,streams:[{url:'https://dub.example/2.m3u8',format:'hls',quality:null}]}],subtitles:[]}]}
    ],providerOrder:['bee']}]`
    const built = buildMiruroEpisodeRows(
      parseMiruroWatch(chunkScript(5, dubShaped), 'dub'),
      'tok-dub-shape',
      fetchedAt
    )
    expect(built.rows).toHaveLength(1)
    expect(built.rows[0]?.audio).toBe('dub')
    expect(built.rows[0]?.sealedSrc).toBe(
      sealMiruroUrl('https://ssub.example/1.m3u8')
    )
    expect(built.duplicateVariants).toEqual(['dub/bee/Vidstream-1'])
  })
})

describe('miruroEpisodeSeed: unit-testable pieces (no network, no sidecar)', () => {
  test('parseEpisodeSeedArgs: single-target mode with defaults', () => {
    const args = parseEpisodeSeedArgs([
      '--token',
      TOKEN,
      '--slug',
      'one-piece',
      '--ep',
      '1179',
    ])
    expect(args.mode).toBe('single')
    expect(args.token).toBe(TOKEN)
    expect(args.slug).toBe('one-piece')
    expect(args.ep).toBe(1179)
    expect(args.audio).toBe('sub')
    expect(args.dry).toBe(false)
    expect(args.sidecarUrl).toBe('http://127.0.0.1:8099')
  })

  test('parseEpisodeSeedArgs: explicit audio, dry and sidecar url', () => {
    const args = parseEpisodeSeedArgs([
      '--token',
      TOKEN,
      '--slug',
      'one-piece',
      '--ep',
      '1100',
      '--audio',
      'dub',
      '--dry',
      '--sidecar-url',
      'http://127.0.0.1:9000',
    ])
    expect(args.audio).toBe('dub')
    expect(args.dry).toBe(true)
    expect(args.sidecarUrl).toBe('http://127.0.0.1:9000')
  })

  test('parseEpisodeSeedArgs: targets mode by default with --limit and --max-episodes', () => {
    const args = parseEpisodeSeedArgs(['--limit', '5', '--max-episodes', '3'])
    expect(args.mode).toBe('targets')
    expect(args.limit).toBe(5)
    expect(args.maxEpisodes).toBe(3)
  })

  test('parseEpisodeSeedArgs rejects invalid input', () => {
    expect(() => parseEpisodeSeedArgs(['--limit', '0'])).toThrow(/limit/)
    expect(() => parseEpisodeSeedArgs(['--limit', '-3'])).toThrow(/limit/)
    expect(() => parseEpisodeSeedArgs(['--limit', 'x'])).toThrow(/limit/)
    expect(() => parseEpisodeSeedArgs(['--token', 't', '--ep', '5'])).toThrow(
      /slug/
    )
    expect(() => parseEpisodeSeedArgs(['--slug', 's', '--ep', '5'])).toThrow(
      /token/
    )
    expect(() => parseEpisodeSeedArgs(['--token', 't', '--slug', 's'])).toThrow(
      /--ep/
    )
    expect(() =>
      parseEpisodeSeedArgs(['--token', 't', '--slug', 's', '--ep', 'x'])
    ).toThrow(/--ep/)
    expect(() =>
      parseEpisodeSeedArgs([
        '--token',
        't',
        '--slug',
        's',
        '--ep',
        '5',
        '--audio',
        'raw',
      ])
    ).toThrow(/audio/)
    expect(() =>
      parseEpisodeSeedArgs([
        '--token',
        't',
        '--slug',
        's',
        '--ep',
        '5',
        '--limit',
        '3',
      ])
    ).toThrow(/mutually exclusive/)
    expect(() => parseEpisodeSeedArgs(['--max-episodes', '-1'])).toThrow(
      /max-episodes/
    )
  })

  test('buildWatchUrl mints the S3 watch url exactly', () => {
    expect(buildWatchUrl(TOKEN, 'one-piece', 1179, 'sub')).toBe(
      'https://miruro.tv/watch/o8FU9Se7l1zWPEIo28kel7S1tthb6ldF/one-piece?ep=1179&audio=sub'
    )
    expect(buildWatchUrl(TOKEN, 'one-piece', 1100, 'dub')).toBe(
      'https://miruro.tv/watch/o8FU9Se7l1zWPEIo28kel7S1tthb6ldF/one-piece?ep=1100&audio=dub'
    )
  })

  test('enumerateEpisodeTargets bounds episodes by the stored counts (S3 rule)', () => {
    const targets = enumerateEpisodeTargets(
      { token: TOKEN, slug: 'one-piece', subCount: 1180, dubCount: 1162 },
      20
    )
    expect(targets).toHaveLength(40)
    expect(targets.slice(0, 20)).toEqual(
      Array.from({ length: 20 }, (_, i) => ({
        ep: i + 1,
        audio: 'sub' as const,
      }))
    )
    expect(targets[20]).toEqual({ ep: 1, audio: 'dub' })
    expect(targets[39]).toEqual({ ep: 20, audio: 'dub' })
  })

  test('enumerateEpisodeTargets skips unavailable audio and honors maxEpisodes=0 as unlimited', () => {
    expect(
      enumerateEpisodeTargets(
        { token: 't', slug: 's', subCount: 3, dubCount: 0 },
        20
      )
    ).toEqual([
      { ep: 1, audio: 'sub' },
      { ep: 2, audio: 'sub' },
      { ep: 3, audio: 'sub' },
    ])
    const unlimited = enumerateEpisodeTargets(
      { token: 't', slug: 's', subCount: 4, dubCount: 2 },
      0
    )
    expect(unlimited).toHaveLength(6)
    expect(unlimited[4]).toEqual({ ep: 1, audio: 'dub' })
  })

  test('formatSeedFailure renders the typed report line exactly', () => {
    expect(
      formatSeedFailure({
        stage: 'parse',
        label: 'one-piece · tok',
        code: 'parse_error',
        message: 'the watch SSR carries no sourcesData payload',
      })
    ).toBe(
      '  · [parse/parse_error] one-piece · tok: the watch SSR carries no sourcesData payload'
    )
  })

  test('asSeedFailure maps MiruroParseError, FetchError envelopes and generic errors', () => {
    const parse = asSeedFailure(
      'parse',
      'label-1',
      new MiruroParseError('boom parse')
    )
    expect(parse).toEqual({
      stage: 'parse',
      label: 'label-1',
      code: 'parse_error',
      message: 'boom parse',
    })

    const fetch = asSeedFailure(
      'fetch',
      'label-2',
      new (require('../src/libs/fetcher.js').FetchError)({
        kind: 'not_found',
        url: 'http://127.0.0.1:8099/fetch',
        status: 502,
        snippet: '{"error":{"code":"upstream_status","message":"HTTP 404"}}',
      })
    )
    expect(fetch.stage).toBe('fetch')
    expect(fetch.code).toBe('upstream_status')
    expect(fetch.message).toContain('HTTP 404')

    const generic = asSeedFailure('upsert', 'label-3', new Error('db down'))
    expect(generic).toEqual({
      stage: 'upsert',
      label: 'label-3',
      code: 'error',
      message: 'db down',
    })
  })
})

describe('type-level sanity of staging rows', () => {
  test('rows satisfy the insert shape', () => {
    const watch = parseMiruroWatch(fixtureHtml, 'sub')
    const built = buildMiruroEpisodeRows(watch, TOKEN)
    const rows: readonly MiruroEpisodeInsert[] = built.rows
    expect(rows.length).toBeGreaterThan(0)
  })
})
