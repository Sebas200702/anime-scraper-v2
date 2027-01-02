import { describe, expect, test } from 'bun:test'
import { AniWorldProvider } from '../src/libs/video-providers/aniworld-provider.js'
import { resolveEmbed } from '../src/libs/video-providers/embed-resolvers.js'

describe('vidmoly embed resolver', () => {
  test('extracts direct m3u8 URL from vidmoly embed HTML', async () => {
    const fetchImpl = (async () =>
      new Response(
        '<script>sources: [{file:"https://prx.vmptp.online/hls2/master.m3u8?t=abc"}]</script>',
        { status: 200 }
      )) as unknown as typeof fetch

    const resolved = await resolveEmbed(
      'https://vidmoly.net/embed-abc123.html',
      { fetchImpl, timeoutMs: 5000 }
    )
    expect(resolved).toEqual({
      src: 'https://prx.vmptp.online/hls2/master.m3u8?t=abc',
      format: 'hls',
      headers: { Referer: 'https://vidmoly.net/' },
      host: 'vidmoly',
    })
  })
})

describe('voe obfuscated JSON resolver', () => {
  test('decodes VOE ROT13 + junk + shift-3 + reverse + base64 JSON payload without eval', async () => {
    const inner = btoa(
      JSON.stringify({ source: 'https://cdn.voe.test/master.m3u8?t=1' })
    )
    const shifted = btoa(
      inner
        .split('')
        .reverse()
        .map((c) => String.fromCharCode(c.charCodeAt(0) + 3))
        .join('')
    )
    const rot13 = (s: string) =>
      s.replace(/[a-zA-Z]/g, (ch) => {
        const base = ch <= 'Z' ? 65 : 97
        return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base)
      })
    const encoded = rot13(shifted).slice(0, 6) + '@$' + rot13(shifted).slice(6)

    const fetchImpl = (async () =>
      new Response(
        `<script type="application/json">${JSON.stringify([encoded])}</script>`,
        { status: 200 }
      )) as unknown as typeof fetch

    const resolved = await resolveEmbed('https://voe.sx/e/abc123', {
      fetchImpl,
      timeoutMs: 5000,
    })
    expect(resolved).toEqual({
      src: 'https://cdn.voe.test/master.m3u8?t=1',
      format: 'hls',
      headers: { Referer: 'https://voe.sx/' },
      host: 'voe',
    })
  })
})

describe('AniWorldProvider (de dub)', () => {
  test('follows /r?t= redirect and unwraps vidmoly to direct HLS', async () => {
    const routes: Record<string, () => Response> = {
      'https://aw.test/anime/stream/frieren/': () =>
        new Response('<a href="/anime/stream/frieren/staffel-1/episode-1">1</a>', {
          status: 200,
        }),
      'https://aw.test/anime/stream/frieren/staffel-1/episode-1': () =>
        new Response(
          '<button data-play-url="/r?t=abc">VOE</button>',
          { status: 200 }
        ),
      'https://aw.test/r?t=abc': () =>
        new Response('', {
          status: 302,
          headers: { location: 'https://vidmoly.net/embed-xyz.html' },
        }),
      'https://vidmoly.net/embed-xyz.html': () =>
        new Response(
          'file: "https://cdn.vmptp.online/hls2/ep1.m3u8?t=1"',
          { status: 200 }
        ),
    }
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString()
      return routes[url]?.() ?? new Response('Not Found', { status: 404 })
    }) as typeof fetch

    const provider = new AniWorldProvider({
      origin: 'https://aw.test',
      fetchImpl,
      embedFetchImpl: fetchImpl,
    })

    const res = await provider.resolveEpisode({
      malId: 52991,
      episodeNumber: 1,
      title: 'Frieren',
    })
    expect(res.sources).toEqual([
      {
        provider: 'aniworld',
        serverName: 'AniWorld (DE)',
        audio: 'dub',
        format: 'hls',
        quality: null,
        src: 'https://cdn.vmptp.online/hls2/ep1.m3u8?t=1',
        headers: { Referer: 'https://vidmoly.net/' },
        priority: 37,
        audioLanguage: 'de',
        hardsubLanguage: null,
      },
    ])
  })
})
