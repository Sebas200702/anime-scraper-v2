import { describe, expect, test } from 'bun:test'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'
import type {
  NormalizedSubtitleTrack,
  NormalizedVideoSource,
  SubtitleProvider,
  VideoSourceProvider,
} from '../src/libs/video-providers/types.js'

const source = (
  overrides: Partial<NormalizedVideoSource> = {}
): NormalizedVideoSource => ({
  provider: 'stub',
  serverName: 'S',
  audio: 'sub',
  format: 'hls',
  quality: null,
  src: 'https://cdn.example.com/a.m3u8',
  headers: null,
  priority: 10,
  audioLanguage: 'ja',
  hardsubLanguage: null,
  ...overrides,
})

const stub = (
  id: string,
  sources: NormalizedVideoSource[],
  subtitles: NormalizedSubtitleTrack[] = []
): VideoSourceProvider => ({
  id,
  resolveEpisode: async () => ({ sources, subtitles }),
})

const lookup = { anilistId: 1, malId: 1, episodeNumber: 1 }

describe('ProviderRegistry language normalization', () => {
  test('canonicalizes subtitle codes using the upstream label and drops unknown codes', async () => {
    const registry = new ProviderRegistry([
      stub(
        'miruro',
        [source()],
        [
          {
            provider: 'sun',
            language: 'po',
            label: 'POL',
            src: 'https://s/pl.vtt',
          },
          {
            provider: 'sun',
            language: 'po',
            label: 'Portuguese (Brazilian)',
            src: 'https://s/br.vtt',
          },
          {
            provider: 'sun',
            language: 'sp',
            label: 'Spanish (Latin American)',
            src: 'https://s/419.vtt',
          },
          { provider: 'sun', language: 'xx', src: 'https://s/unknown.vtt' },
        ]
      ),
    ])
    const { subtitles } = await registry.resolveAll(lookup)
    expect(subtitles.map((s) => [s.language, s.src])).toEqual([
      ['pl', 'https://s/pl.vtt'],
      ['pt-BR', 'https://s/br.vtt'],
      ['es-419', 'https://s/419.vtt'],
    ])
    expect(subtitles.every((s) => s.label === undefined)).toBe(true)
  })

  test('drops forced tracks, which only translate on-screen signs', async () => {
    const tracks = [
      ['sp', 'Spanish (Spain, European, Forced)', 'https://s/forced.vtt'],
      ['sp', 'Spanish (Spain, European)', 'https://s/full.vtt'],
      ['sp', 'Spanish (Spain, European, SDH)', 'https://s/sdh.vtt'],
      ['en', 'English (CR ASS) English [Forced])', 'https://s/en-forced.vtt'],
    ].map(([language = '', label, src = '']) => ({
      provider: 'sun',
      language,
      label,
      src,
    }))
    const registry = new ProviderRegistry([stub('miruro', [source()], tracks)])
    const full = ['https://s/full.vtt', 'https://s/sdh.vtt']

    const all = await registry.resolveAll(lookup)
    expect(all.subtitles.map(({ src }) => src)).toEqual(full)
    const promoted = await registry.resolveAndPromote(lookup)
    expect(promoted.subtitles.map(({ src }) => src)).toEqual(full)
  })

  test('dedups subtitles on canonical code + src across providers', async () => {
    const shared = 'https://s/en.vtt'
    const registry = new ProviderRegistry(
      [
        stub(
          'a',
          [source({ provider: 'a' })],
          [
            { provider: 'a', language: 'en', src: shared },
            { provider: 'a', language: 'en', src: 'https://s/en2.vtt' },
          ]
        ),
        stub(
          'b',
          [source({ provider: 'b' })],
          [{ provider: 'b', language: 'English', src: shared }]
        ),
      ],
      null,
      [
        {
          id: 'os',
          resolveSubtitles: async () => [
            { provider: 'os', language: 'eng', src: shared },
          ],
        } satisfies SubtitleProvider,
      ]
    )
    const { subtitles } = await registry.resolveAll(lookup)
    expect(subtitles.map((s) => [s.language, s.src])).toEqual([
      ['en', shared],
      ['en', 'https://s/en2.vtt'],
    ])
  })

  test('keeps exact-duplicate dedup of unchanged codes (previous behavior)', async () => {
    const registry = new ProviderRegistry([
      stub(
        'a',
        [source()],
        [
          { provider: 'a', language: 'es', src: 'https://s/es.vtt' },
          { provider: 'a', language: 'es', src: 'https://s/es.vtt' },
        ]
      ),
    ])
    const { subtitles } = await registry.resolveAll(lookup)
    expect(subtitles).toHaveLength(1)
    expect(subtitles[0]?.language).toBe('es')
  })

  test('canonicalizes source languages and nulls unknown ones', async () => {
    const registry = new ProviderRegistry([
      stub('tatakai', [
        source({
          provider: 'tatakai',
          audio: 'dub',
          audioLanguage: 'por',
          hardsubLanguage: null,
        }),
        source({
          provider: 'weird',
          audioLanguage: 'zzz',
          hardsubLanguage: 'es-MX',
        }),
      ]),
    ])
    const { sources } = await registry.resolveAll(lookup)
    const byProvider = new Map(sources.map((s) => [s.provider, s]))
    expect(byProvider.get('tatakai')?.audioLanguage).toBe('pt')
    expect(byProvider.get('weird')?.audioLanguage).toBeNull()
    expect(byProvider.get('weird')?.hardsubLanguage).toBe('es-419')
  })

  test('keeps source dedup by provider + audio (previous behavior)', async () => {
    const registry = new ProviderRegistry([
      stub('a', [
        source({ priority: 30, src: 'https://x/slow.m3u8' }),
        source({ priority: 10, src: 'https://x/fast.m3u8' }),
      ]),
    ])
    const { sources } = await registry.resolveAll(lookup)
    expect(sources.map((s) => s.src)).toEqual(['https://x/fast.m3u8'])
  })
})

describe('ProviderRegistry per-provider deadline', () => {
  test('returns the fast providers when a slow one exceeds the deadline', async () => {
    const slow: VideoSourceProvider = {
      id: 'slow',
      resolveEpisode: () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                sources: [source({ provider: 'slow' })],
                subtitles: [],
              }),
            400
          )
        ),
    }
    const registry = new ProviderRegistry(
      [stub('fast', [source({ provider: 'fast' })]), slow],
      null,
      [],
      { providerDeadlineMs: 50 }
    )
    const started = Date.now()
    const result = await registry.resolveAll(lookup)
    expect(Date.now() - started).toBeLessThan(300)
    expect(result.providers).toEqual(['fast'])
    expect(result.sources.map((s) => s.provider)).toEqual(['fast'])
  })

  test('a provider rejecting after the deadline does not surface an unhandled rejection', async () => {
    const late: VideoSourceProvider = {
      id: 'late',
      resolveEpisode: () =>
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('x')), 120)
        ),
    }
    const registry = new ProviderRegistry([late], null, [], {
      providerDeadlineMs: 20,
    })
    const result = await registry.resolveAll(lookup)
    expect(result.sources).toEqual([])
    await new Promise((resolve) => setTimeout(resolve, 200))
  })

  test('providers inside the deadline are unaffected', async () => {
    const registry = new ProviderRegistry(
      [stub('a', [source({ provider: 'a' })])],
      null,
      [],
      { providerDeadlineMs: 1000 }
    )
    expect((await registry.resolveAll(lookup)).providers).toEqual(['a'])
  })
})
