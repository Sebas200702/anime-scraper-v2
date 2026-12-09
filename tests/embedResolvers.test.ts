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
      'https://uqload.io/embed-1.html',
      'https://voe.sx/e/2',
      'https://www.mp4upload.com/embed-1.html',
      'https://www.yourupload.com/embed/1',
    ]
    expect(orderEmbeds(urls)).toEqual([
      'https://www.yourupload.com/embed/1',
      'https://www.mp4upload.com/embed-1.html',
      'https://uqload.io/embed-1.html',
      'https://streamwish.to/e/1',
      'https://voe.sx/e/2',
    ])
  })
})
