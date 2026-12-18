import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { AnimeAv1Provider } from '../src/libs/video-providers/animeav1-provider.js'
import {
  AnimeGratisEsProvider,
  AnimeGratisProvider,
} from '../src/libs/video-providers/animegratis-provider.js'
import {
  HenaojaraEsProvider,
  HenaojaraSubLatProvider,
} from '../src/libs/video-providers/henaojara-provider.js'
import {
  LatanimeEsProvider,
  LatanimeProvider,
} from '../src/libs/video-providers/latanime-provider.js'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'
import { TioAnimeProvider } from '../src/libs/video-providers/tioanime-provider.js'
import { createProviderServerHandler } from '../src/server/providerServer.js'

const SPANISH_CLASSES = [
  'AnimeAv1Provider',
  'TioAnimeProvider',
  'LatanimeProvider',
  'LatanimeEsProvider',
  'AnimeGratisProvider',
  'AnimeGratisEsProvider',
] as const

// Disabled on /v1/resolve (code kept): Es had 0/15 lookups in the playback
// audit; SubLat origin returns 520 on every route.
const DISABLED_CLASSES = [
  'HenaojaraEsProvider',
  'HenaojaraSubLatProvider',
] as const

const SPANISH_IDS = [
  'animeav1',
  'tioanime',
  'latanime',
  'latanime-es',
  'henaojara',
  'henaojara-es',
  'animegratis',
  'animegratis-es',
]

describe('server.ts registers the Spanish providers', () => {
  const serverSource = readFileSync(
    new URL('../src/server.ts', import.meta.url),
    'utf8'
  )

  test.each([...SPANISH_CLASSES])('%s is constructed exactly once', (name) => {
    const matches = serverSource.match(new RegExp(`new ${name}\\(`, 'g'))
    expect(matches?.length).toBe(1)
  })

  test.each([...DISABLED_CLASSES])('%s is not registered', (name) => {
    expect(serverSource).not.toMatch(new RegExp(`new ${name}\\(`))
  })
})

describe('Spanish providers in the registry', () => {
  const providers = [
    new AnimeAv1Provider(),
    new TioAnimeProvider(),
    new LatanimeProvider(),
    new LatanimeEsProvider(),
    new HenaojaraSubLatProvider(),
    new HenaojaraEsProvider(),
    new AnimeGratisProvider(),
    new AnimeGratisEsProvider(),
  ]

  test('exposes unique ids and /health lists them', async () => {
    const registry = new ProviderRegistry(providers)
    expect([...registry.providerIds]).toEqual(SPANISH_IDS)
    expect(new Set(registry.providerIds).size).toBe(SPANISH_IDS.length)

    const handler = createProviderServerHandler({
      providerIds: registry.providerIds,
      resolve: async () => ({
        resolved: false,
        sourcesPromoted: 0,
        subtitlesPromoted: 0,
        providers: [],
        complete: true,
        pendingProviders: [],
        sources: [],
        subtitles: [],
      }),
    })
    const response = await handler(new Request('http://localhost/health'))
    expect(await response.json()).toEqual({ ok: true, providers: SPANISH_IDS })
  })
})
