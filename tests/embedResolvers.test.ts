import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  orderEmbeds,
  resolveEmbed,
} from '../src/libs/video-providers/embed-resolvers.js'

const fixture = (name: string): string =>
  readFileSync(join(import.meta.dir, 'fixtures/embeds', name), 'utf8')

interface Recorded {
  readonly url: string
  readonly headers: Headers
}

const createMockFetch = (
  routes: Record<
    string,
    string | ((signal?: AbortSignal | null) => Promise<Response>)
  >
) => {
  const requests: Recorded[] = []
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString()
    requests.push({ url, headers: new Headers(init?.headers) })
    const handler = routes[url]
    if (handler === undefined) return new Response('nope', { status: 404 })
    if (typeof handler === 'function') return handler(init?.signal)
    return new Response(handler, { status: 200 })
  }) as typeof fetch
  return { fetchImpl, requests }
}

const OPTIONS = { timeoutMs: 1_000 }

describe('resolveEmbed', () => {
  test('YourUpload: og:video becomes an mp4 source with Referer', async () => {
    const url = 'https://www.yourupload.com/embed/abc'
    const { fetchImpl } = createMockFetch({ [url]: fixture('yourupload.html') })
    const result = await resolveEmbed(url, { ...OPTIONS, fetchImpl })
    expect(result).toEqual({
      src: 'https://vidcache.net:8161/a20260101/episode-1.mp4',
      format: 'mp4',
      headers: { Referer: 'https://yourupload.com' },
      host: 'yourupload',
    })
  })

  test('YourUpload: novideo placeholder resolves to null', async () => {
    const url = 'https://www.yourupload.com/embed/gone'
    const { fetchImpl } = createMockFetch({
      [url]: fixture('yourupload-novideo.html'),
    })
    expect(await resolveEmbed(url, { ...OPTIONS, fetchImpl })).toBeNull()
  })

  test('MP4Upload: script src becomes an mp4 source', async () => {
    const url = 'https://www.mp4upload.com/embed-abcdef.html'
    const { fetchImpl } = createMockFetch({ [url]: fixture('mp4upload.html') })
    const result = await resolveEmbed(url, { ...OPTIONS, fetchImpl })
    expect(result).toEqual({
      src: 'https://a4.mp4upload.com:183/d/abcdef/video.mp4',
      format: 'mp4',
      headers: { Referer: 'https://a1.mp4upload.com' },
      host: 'mp4upload',
    })
  })

  test('Uqload: plain sources array, Referer is the embed origin', async () => {
    const url = 'https://uqload.io/embed-abc123.html'
    const { fetchImpl } = createMockFetch({ [url]: fixture('uqload.html') })
    const result = await resolveEmbed(url, { ...OPTIONS, fetchImpl })
    expect(result).toEqual({
      src: 'https://m90.uqload.io/abc123/v.mp4',
      format: 'mp4',
      headers: { Referer: 'https://uqload.io/' },
      host: 'uqload',
    })
  })

  test('Uqload: packed script is unpacked; mirror domains are detected', async () => {
    const url = 'https://uqload.is/embed-packed.html'
    const { fetchImpl } = createMockFetch({
      [url]: fixture('uqload-packed.html'),
    })
    const result = await resolveEmbed(url, { ...OPTIONS, fetchImpl })
    expect(result?.src).toBe('https://uqcdn.net/abc/v.mp4')
    expect(result?.host).toBe('uqload')
  })

  test('Ok.ru: hlsManifestUrl from data-options becomes an hls source', async () => {
    const url = 'https://ok.ru/videoembed/123456'
    const { fetchImpl } = createMockFetch({ [url]: fixture('okru-hls.html') })
    const result = await resolveEmbed(url, { ...OPTIONS, fetchImpl })
    expect(result).toEqual({
      src: 'https://vd123.mycdn.me/video.m3u8?type=1&sig=abc',
      format: 'hls',
      headers: { Referer: 'https://ok.ru/' },
      host: 'okru',
    })
  })

  test('Ok.ru: odnoklassniki mirror prefers full quality from videos[]', async () => {
    const url = 'https://odnoklassniki.ru/videoembed/654321'
    const { fetchImpl } = createMockFetch({
      [url]: fixture('okru-videos.html'),
    })
    const result = await resolveEmbed(url, { ...OPTIONS, fetchImpl })
    expect(result).toEqual({
      src: 'https://vd123.mycdn.me/full.mp4?a=1&b=2',
      format: 'mp4',
      headers: { Referer: 'https://ok.ru/' },
      host: 'okru',
    })
  })

  test('Ok.ru: ondemandHls fallback and malformed data-options returns null', async () => {
    const ondemandUrl = 'https://ok.ru/videoembed/ondemand'
    const brokenUrl = 'https://ok.ru/videoembed/broken'
    const { fetchImpl } = createMockFetch({
      [ondemandUrl]:
        '<div data-options="{&quot;flashvars&quot;:{&quot;metadata&quot;:&quot;{\\&quot;ondemandHls\\&quot;:\\&quot;https://vd.mycdn.me/od.m3u8\\&quot;}&quot;}}"></div>',
      [brokenUrl]: '<div data-options="{not valid json"></div>',
    })
    expect(await resolveEmbed(ondemandUrl, { ...OPTIONS, fetchImpl })).toEqual({
      src: 'https://vd.mycdn.me/od.m3u8',
      format: 'hls',
      headers: { Referer: 'https://ok.ru/' },
      host: 'okru',
    })
    expect(await resolveEmbed(brokenUrl, { ...OPTIONS, fetchImpl })).toBeNull()
  })

  test('Sendvid: source tag and video_source script variable', async () => {
    const tagUrl = 'https://sendvid.com/embed/abc123'
    const scriptUrl = 'https://www.sendvid.com/embed/def456'
    const { fetchImpl } = createMockFetch({
      [tagUrl]: fixture('sendvid.html'),
      [scriptUrl]:
        '<script>var video_source = "https://cdn.sendvid.com/v/def456.mp4";</script>',
    })
    expect(await resolveEmbed(tagUrl, { ...OPTIONS, fetchImpl })).toEqual({
      src: 'https://cdn.sendvid.com/v/abc123.mp4',
      format: 'mp4',
      headers: { Referer: 'https://sendvid.com/' },
      host: 'sendvid',
    })
    expect(await resolveEmbed(scriptUrl, { ...OPTIONS, fetchImpl })).toEqual({
      src: 'https://cdn.sendvid.com/v/def456.mp4',
      format: 'mp4',
      headers: { Referer: 'https://sendvid.com/' },
      host: 'sendvid',
    })
  })

  test('Sibnet: relative player.src becomes absolute mp4 with Referer', async () => {
    const url = 'https://video.sibnet.ru/shell.php?videoid=987654'
    const rootUrl = 'https://sibnet.ru/shell.php?videoid=111'
    const emptyUrl = 'https://video.sibnet.ru/shell.php?videoid=empty'
    const { fetchImpl } = createMockFetch({
      [url]: fixture('sibnet.html'),
      [rootUrl]:
        '<script>player.src([{ src: "https://video.sibnet.ru/v/xyz/111.mp4" }]);</script>',
      [emptyUrl]: '<html><body>no player</body></html>',
    })
    expect(await resolveEmbed(url, { ...OPTIONS, fetchImpl })).toEqual({
      src: 'https://video.sibnet.ru/v/abcdef123456/987654.mp4',
      format: 'mp4',
      headers: { Referer: 'https://video.sibnet.ru/' },
      host: 'sibnet',
    })
    expect(await resolveEmbed(rootUrl, { ...OPTIONS, fetchImpl })).toEqual({
      src: 'https://video.sibnet.ru/v/xyz/111.mp4',
      format: 'mp4',
      headers: { Referer: 'https://video.sibnet.ru/' },
      host: 'sibnet',
    })
    expect(await resolveEmbed(emptyUrl, { ...OPTIONS, fetchImpl })).toBeNull()
  })

  test('Kwik: packed script and direct m3u8 across kwik mirrors', async () => {
    const packedUrl = 'https://kwik.si/e/ep1'
    const directUrl = 'https://kwik.cx/e/ep2'
    const linkUrl = 'https://kwik.link/e/ep3'
    const emptyUrl = 'https://kwik.si/e/empty'
    const { fetchImpl } = createMockFetch({
      [packedUrl]: fixture('kwik.html'),
      [directUrl]:
        '<script>const url = "https://vault.owocdn.top/direct/master.m3u8?sig=1";</script>',
      [linkUrl]: fixture('kwik.html'),
      [emptyUrl]: '<html><body><script>const x = 1;</script></body></html>',
    })
    expect(await resolveEmbed(packedUrl, { ...OPTIONS, fetchImpl })).toEqual({
      src: 'https://vault.owocdn.top/stream/abc/uwu.m3u8',
      format: 'hls',
      headers: { Referer: 'https://kwik.si/' },
      host: 'kwik',
    })
    expect(await resolveEmbed(directUrl, { ...OPTIONS, fetchImpl })).toEqual({
      src: 'https://vault.owocdn.top/direct/master.m3u8?sig=1',
      format: 'hls',
      headers: { Referer: 'https://kwik.cx/' },
      host: 'kwik',
    })
    expect(await resolveEmbed(linkUrl, { ...OPTIONS, fetchImpl })).toEqual({
      src: 'https://vault.owocdn.top/stream/abc/uwu.m3u8',
      format: 'hls',
      headers: { Referer: 'https://kwik.link/' },
      host: 'kwik',
    })
    expect(await resolveEmbed(emptyUrl, { ...OPTIONS, fetchImpl })).toBeNull()
  })

  test('VOE: direct hls source and mirror mp4 source', async () => {
    const url = 'https://voe.sx/e/ep1'
    const mirrorUrl = 'https://jilliandescribecompany.com/e/ep2'
    const { fetchImpl } = createMockFetch({
      [url]: fixture('voe-direct.html'),
      [mirrorUrl]:
        '<script>const s = {"mp4": "https://cdn.voe-edge.net/ep2.mp4"};</script>',
    })
    expect(await resolveEmbed(url, { ...OPTIONS, fetchImpl })).toEqual({
      src: 'https://cdn.voe-edge.net/streams/ep1/master.m3u8',
      format: 'hls',
      headers: { Referer: 'https://voe.sx/' },
      host: 'voe',
    })
    expect(await resolveEmbed(mirrorUrl, { ...OPTIONS, fetchImpl })).toEqual({
      src: 'https://cdn.voe-edge.net/ep2.mp4',
      format: 'mp4',
      headers: { Referer: 'https://jilliandescribecompany.com/' },
      host: 'voe',
    })
  })

  test('VOE: follows JS redirect once and decodes base64 source', async () => {
    const initialUrl = 'https://voe-unblock.com/e/abc123'
    const redirectUrl = 'https://markstyleall.com/e/abc123'
    const { fetchImpl, requests } = createMockFetch({
      [initialUrl]: fixture('voe-redirect.html'),
      [redirectUrl]: fixture('voe-base64.html'),
    })
    const result = await resolveEmbed(initialUrl, { ...OPTIONS, fetchImpl })
    expect(result).toEqual({
      src: 'https://cdn.voe-edge.net/b64/master.m3u8',
      format: 'hls',
      headers: { Referer: 'https://voe-unblock.com/' },
      host: 'voe',
    })
    expect(requests.map((r) => r.url)).toEqual([initialUrl, redirectUrl])
    expect(requests[1]?.headers.get('user-agent')).toContain('Mozilla/5.0')
  })

  test('VOE: failed redirect resolves to null', async () => {
    const initialUrl = 'https://voe.sx/e/dead-redirect'
    const { fetchImpl } = createMockFetch({
      [initialUrl]: fixture('voe-redirect.html'),
    })
    expect(await resolveEmbed(initialUrl, { ...OPTIONS, fetchImpl })).toBeNull()
  })

  test('Dood: fetches /pass_md5/ with embed Referer and builds signed URL', async () => {
    const embedUrl = 'https://dood.ws/e/video1'
    const passMd5Url = 'https://dood.ws/pass_md5/998877-abcdef/hashval'
    const { fetchImpl, requests } = createMockFetch({
      [embedUrl]: fixture('dood.html'),
      [passMd5Url]: 'https://cdn-dood.example.net/stream/part-',
    })
    const result = await resolveEmbed(embedUrl, { ...OPTIONS, fetchImpl })
    expect(result).not.toBeNull()
    expect(result?.host).toBe('dood')
    expect(result?.format).toBe('mp4')
    expect(result?.headers).toEqual({ Referer: 'https://dood.ws/' })
    expect(result?.src).toMatch(
      /^https:\/\/cdn-dood\.example\.net\/stream\/part-[A-Za-z0-9]{10}\?token=tok123xyz&expiry=\d+$/
    )
    expect(requests).toHaveLength(2)
    expect(requests[1]?.url).toBe(passMd5Url)
    expect(requests[1]?.headers.get('referer')).toBe(embedUrl)
    expect(requests[1]?.headers.get('user-agent')).toContain('Mozilla/5.0')
  })

  test('Dood: bysekoze.com mirror is detected and invalid pass_md5 returns null', async () => {
    const mirrorUrl = 'https://bysekoze.com/e/video2'
    const passMd5Url = 'https://bysekoze.com/pass_md5/998877-abcdef/hashval'
    const badUrl = 'https://doodstream.com/e/bad'
    const badPassMd5Url =
      'https://doodstream.com/pass_md5/998877-abcdef/hashval'
    const { fetchImpl } = createMockFetch({
      [mirrorUrl]: fixture('dood.html'),
      [passMd5Url]: 'https://cdn-bysekoze.example.net/v/',
      [badUrl]: fixture('dood.html'),
      [badPassMd5Url]: 'expired',
    })
    const result = await resolveEmbed(mirrorUrl, { ...OPTIONS, fetchImpl })
    expect(result?.host).toBe('dood')
    expect(result?.headers).toEqual({ Referer: 'https://bysekoze.com/' })
    expect(result?.src).toMatch(
      /^https:\/\/cdn-bysekoze\.example\.net\/v\/[A-Za-z0-9]{10}\?token=tok123xyz&expiry=\d+$/
    )
    expect(await resolveEmbed(badUrl, { ...OPTIONS, fetchImpl })).toBeNull()
  })

  test('m3u8 sources are reported as hls', async () => {
    const url = 'https://uqload.com/embed-hls.html'
    const { fetchImpl } = createMockFetch({
      [url]:
        '<script>sources: ["https://cdn.example.net/master.m3u8"]</script>',
    })
    expect((await resolveEmbed(url, { ...OPTIONS, fetchImpl }))?.format).toBe(
      'hls'
    )
  })

  test('unknown host or invalid URL: null without fetching', async () => {
    const { fetchImpl, requests } = createMockFetch({})
    expect(
      await resolveEmbed('https://streamwish.to/e/x', { ...OPTIONS, fetchImpl })
    ).toBeNull()
    expect(
      await resolveEmbed('not a url', { ...OPTIONS, fetchImpl })
    ).toBeNull()
    expect(requests).toHaveLength(0)
  })

  test('404 and network failure resolve to null', async () => {
    const { fetchImpl } = createMockFetch({
      'https://www.yourupload.com/embed/boom': async () => {
        throw new TypeError('network down')
      },
    })
    expect(
      await resolveEmbed('https://www.yourupload.com/embed/missing', {
        ...OPTIONS,
        fetchImpl,
      })
    ).toBeNull()
    expect(
      await resolveEmbed('https://www.yourupload.com/embed/boom', {
        ...OPTIONS,
        fetchImpl,
      })
    ).toBeNull()
  })

  test('timeout resolves to null', async () => {
    const url = 'https://www.mp4upload.com/embed-slow.html'
    const { fetchImpl } = createMockFetch({
      [url]: (signal) =>
        new Promise<Response>((_, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason))
        }),
    })
    const result = await resolveEmbed(url, { fetchImpl, timeoutMs: 20 })
    expect(result).toBeNull()
  })

  test('only whitelisted headers are returned; referer is sent to the embed', async () => {
    const url = 'https://www.yourupload.com/embed/abc'
    const { fetchImpl, requests } = createMockFetch({
      [url]: fixture('yourupload.html'),
    })
    const result = await resolveEmbed(url, {
      ...OPTIONS,
      fetchImpl,
      referer: 'https://tioanime.com/ver/x-1',
    })
    expect(requests[0]?.headers.get('referer')).toBe(
      'https://tioanime.com/ver/x-1'
    )
    for (const name of Object.keys(result?.headers ?? {})) {
      expect(['referer', 'origin', 'user-agent']).toContain(name.toLowerCase())
    }
  })
})

describe('orderEmbeds', () => {
  test('resolvable hosts first by reliability, unknown last, stable', () => {
    const urls = [
      'https://streamwish.to/e/1',
      'https://bysekoze.com/e/1',
      'https://uqload.io/embed-1.html',
      'https://voe.sx/e/2',
      'https://kwik.si/e/1',
      'https://sendvid.com/embed/1',
      'https://video.sibnet.ru/shell.php?videoid=1',
      'https://example.com/unknown',
      'https://ok.ru/videoembed/1',
      'https://www.mp4upload.com/embed-1.html',
      'https://www.yourupload.com/embed/1',
    ]
    expect(orderEmbeds(urls)).toEqual([
      'https://www.yourupload.com/embed/1',
      'https://www.mp4upload.com/embed-1.html',
      'https://ok.ru/videoembed/1',
      'https://sendvid.com/embed/1',
      'https://video.sibnet.ru/shell.php?videoid=1',
      'https://kwik.si/e/1',
      'https://uqload.io/embed-1.html',
      'https://voe.sx/e/2',
      'https://bysekoze.com/e/1',
      'https://streamwish.to/e/1',
      'https://example.com/unknown',
    ])
  })
})
