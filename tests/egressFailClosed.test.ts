import { afterEach, describe, expect, test } from 'bun:test'
import { setEgressGuard } from '../src/libs/egress/guard.js'
import { startEgress } from '../src/libs/egress/start.js'
import {
  WARP_PROXY_URL,
  getProviderProxyUrl,
} from '../src/libs/video-providers/provider-proxy.js'
import { createProviderServerHandler } from '../src/server/providerServer.js'

afterEach(() => setEgressGuard(undefined))

describe('without WARP configured', () => {
  test('production never falls back to a direct connection', async () => {
    for (const profile of [undefined, '  ']) {
      const env: Record<string, string | undefined> = {
        NODE_ENV: 'production',
        WARP_WIREGUARD_CONF_B64: profile,
      }
      expect(getProviderProxyUrl(env)).toBe(WARP_PROXY_URL)
      const egress = startEgress(env)
      expect(egress?.monitor.status().up).toBe(false)
      await egress?.stop()
    }
  })

  test('development stays direct', () => {
    expect(getProviderProxyUrl({})).toBeUndefined()
    expect(startEgress({})).toBeUndefined()
  })
})

describe('resolve endpoints while the tunnel is down', () => {
  const state = { up: false, calls: 0 }
  const video = {
    resolved: false,
    sourcesPromoted: 0,
    subtitlesPromoted: 0,
    providers: [],
    complete: true,
    pendingProviders: [],
    sources: [],
    subtitles: [],
  }
  const manga = {
    resolved: false,
    chaptersPromoted: 0,
    providers: [],
    complete: true,
    pendingProviders: [],
  }
  const count = <T>(value: T): T => {
    state.calls += 1
    return value
  }
  const handler = createProviderServerHandler({
    providerIds: [],
    resolve: async () => count(video),
    startMangaResolve: () => {
      const full = Promise.resolve(count(manga))
      return { first: full, full }
    },
    resolveMangaPages: async () => count(undefined),
    resolveMusic: async () => count({ sources: [] }),
    resolvePreview: async () => count({ previews: [] }),
    resolveLyrics: async () => count({ lyrics: null }),
  })

  test.each([
    ['/v1/resolve', { malId: 1, episodeNumber: 1 }],
    ['/v1/resolve', { malId: 2, episodeNumber: 1, mode: 'first' }],
    ['/v1/resolve-manga', { malId: 1 }],
    ['/v1/resolve-manga-pages', { provider: 'demo', ref: 'x' }],
    ['/v1/resolve-music', { musicId: 1 }],
    ['/v1/resolve-preview', { musicId: 1 }],
    ['/v1/resolve-lyrics', { musicId: 1 }],
  ])(
    '%s %p answers 503 and is asked again after recovery',
    async (path, body) => {
      setEgressGuard({
        ready: async () => state.up,
        confirm: async () => state.up,
        status: () => ({ up: state.up, outages: 0 }),
      })
      const post = () =>
        handler(
          new Request(`http://scraper${path}`, {
            method: 'POST',
            body: JSON.stringify(body),
          })
        )
      state.up = false
      state.calls = 0
      expect((await post()).status).toBe(503)
      state.up = true
      expect((await post()).status).toBe(200)
      expect(state.calls).toBe(2)
    }
  )
})
