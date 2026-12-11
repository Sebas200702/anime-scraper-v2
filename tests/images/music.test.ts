import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  TransientProviderError,
  createMusicClient,
} from '../../src/libs/images/music/client.js'
import type { MediaWriter } from '../../src/libs/images/music/media.js'
import {
  parseCaaFront,
  parseItunes,
  parseMusicBrainz,
  upscaleArtwork,
} from '../../src/libs/images/music/providers.js'
import { runMusic } from '../../src/libs/images/music/run.js'
import {
  MIN_SIMILARITY,
  decide,
  normalizeName,
  similarity,
} from '../../src/libs/images/music/similarity.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../src/libs/images/music/state.js'

const fx = (n: string) =>
  JSON.parse(readFileSync(`tests/fixtures/images/music/${n}`, 'utf8'))
const scratch = () => createJsonStore(mkdtempSync(join(tmpdir(), 'mu-')))

describe('similarity filter', () => {
  test('threshold and normalization', () => {
    expect(MIN_SIMILARITY).toBe(0.85)
    expect(normalizeName("Don't Stop!  (TV)")).toBe('don t stop tv')
    expect(similarity('Dororo no Uta', 'dororo no uta')).toBe(1)
    expect(similarity('Dororo no Uta', 'Totally Different')).toBeLessThan(0.5)
  })

  test('both title and artist must pass', () => {
    const track = { title: 'Unravel', artists: ['TK from 凛として時雨'] }
    expect(
      decide([{ title: 'unravel', artist: 'TK from 凛として時雨' }], track).kind
    ).toBe('accept')
    // right title, wrong artist
    expect(
      decide([{ title: 'Unravel', artist: 'Someone Else' }], track).kind
    ).toBe('none')
    // right artist, wrong title
    expect(
      decide([{ title: 'Another Song', artist: 'TK from 凛として時雨' }], track)
        .kind
    ).toBe('none')
    // alias in DB artist list
    expect(
      decide([{ title: 'Unravel', artist: 'TK' }], {
        title: 'Unravel',
        artists: ['X', 'TK'],
      }).kind
    ).toBe('accept')
  })

  test('different artists passing = ambiguous; same artist re-releases are fine', () => {
    const track = { title: 'Song', artists: ['Artist One', 'Artist Ones'] }
    expect(
      decide(
        [
          { title: 'Song', artist: 'Artist One' },
          { title: 'Song', artist: 'Artist Ones' },
        ],
        track
      ).kind
    ).toBe('ambiguous')
    expect(
      decide(
        [
          { title: 'Song', artist: 'Artist One' },
          { title: 'Song', artist: 'artist one' },
        ],
        track
      ).kind
    ).toBe('accept')
  })
})

describe('provider parsing', () => {
  test('itunes: needs art, upscales to 600', () => {
    const c = parseItunes(fx('itunes.json'))
    expect(c).toHaveLength(2)
    expect(c[0]?.artwork.endsWith('/600x600bb.jpg')).toBe(true)
    expect(upscaleArtwork('https://x/y/100x100bb.png')).toBe(
      'https://x/y/600x600bb.png'
    )
  })

  test('musicbrainz: keeps valid mbids only; caa picks the approved front', () => {
    const c = parseMusicBrainz(fx('musicbrainz.json'))
    expect(c).toEqual([
      {
        title: 'Dororo no Uta',
        artist: 'Toshiko Fujita',
        releaseIds: ['76df3287-6cda-33eb-8e9a-044b5e15ffdd'],
      },
    ])
    expect(parseCaaFront(fx('caa.json'))).toBe(
      'https://coverartarchive.org/release/r/front-500.jpg'
    )
    expect(parseCaaFront({ images: [] })).toBeUndefined()
  })
})

describe('music run', () => {
  const writerOf = (
    saved: { items: unknown[]; source: string }[]
  ): MediaWriter => ({
    existingKeys: async () => new Set(),
    save: async (items, source) => (
      saved.push({ items, source }), items.length
    ),
  })
  const target = {
    musicId: 1,
    title: 'Unravel',
    artists: ['TK from 凛として時雨'],
  }

  test('itunes JP hit is saved via the writer as music cover/itunes', async () => {
    const saved: { items: unknown[]; source: string }[] = []
    const countries: string[] = []
    const report = await runMusic(
      [target, { musicId: 2, title: 'X', artists: [] }],
      {
        client: {
          itunes: async (_t, country) => (
            countries.push(country), parseItunes(fx('itunes.json'))
          ),
          musicbrainz: async () => [],
          caaFront: async () => undefined,
        },
        writer: writerOf(saved),
        processed: await createProcessedSet(scratch()),
        dry: false,
        concurrency: 1,
      }
    )
    expect(countries).toEqual(['JP'])
    expect(report).toMatchObject({ itunesAccepted: 1, noArtist: 1 })
    expect(saved[0]?.source).toBe('itunes')
    expect(saved[0]?.items[0]).toMatchObject({
      entityType: 'music',
      entityId: 1,
      mediaType: 'cover',
      priority: 50,
    })
  })

  test('falls through to US, then MusicBrainz + CAA', async () => {
    const saved: { items: unknown[]; source: string }[] = []
    const countries: string[] = []
    const report = await runMusic(
      [{ musicId: 5, title: 'Dororo no Uta', artists: ['Toshiko Fujita'] }],
      {
        client: {
          itunes: async (_t, c) => (countries.push(c), []),
          musicbrainz: async () => parseMusicBrainz(fx('musicbrainz.json')),
          caaFront: async () => parseCaaFront(fx('caa.json')),
        },
        writer: writerOf(saved),
        processed: await createProcessedSet(scratch()),
        dry: false,
        concurrency: 1,
      }
    )
    expect(countries).toEqual(['JP', 'US'])
    expect(report.musicbrainzAccepted).toBe(1)
    expect(saved[0]?.source).toBe('musicbrainz')
  })

  test('no confident match -> nothing inserted; dry inserts nothing', async () => {
    const saved: { items: unknown[]; source: string }[] = []
    const report = await runMusic([target], {
      client: {
        itunes: async () => [
          {
            title: 'Other',
            artist: 'Nobody',
            artwork: 'https://is1-ssl.mzstatic.com/a/600x600bb.jpg',
          },
        ],
        musicbrainz: async () => [],
        caaFront: async () => undefined,
      },
      writer: writerOf(saved),
      processed: await createProcessedSet(scratch()),
      dry: true,
      concurrency: 1,
    })
    expect(report.noMatch).toBe(1)
    expect(saved).toHaveLength(0)
  })

  test('provider 5xx leaves the track for later without stopping the run', async () => {
    const processed = await createProcessedSet(scratch())
    const report = await runMusic([target], {
      client: {
        itunes: async () => [],
        musicbrainz: async () => {
          throw new TransientProviderError('503')
        },
        caaFront: async () => undefined,
      },
      writer: writerOf([]),
      processed,
      dry: false,
      concurrency: 1,
    })
    expect(report.unavailable).toBe(1)
    expect(processed.has('1')).toBe(false)
  })

  test('client retries 5xx then raises transient', async () => {
    let calls = 0
    const res = (status: number) => ({
      status,
      text: '{}',
      headers: { get: () => null },
    })
    const client = createMusicClient({
      itunes: { request: async () => res(200) },
      musicbrainz: { request: async () => (calls++, res(503)) },
      caa: { request: async () => res(404) },
      store: scratch(),
      wait: async () => {},
    })
    await expect(client.musicbrainz('a', 'b')).rejects.toBeInstanceOf(
      TransientProviderError
    )
    expect(calls).toBe(3)
    expect(
      await client.caaFront('76df3287-6cda-33eb-8e9a-044b5e15ffdd')
    ).toBeUndefined()
  })
})

describe('music transient failures', () => {
  test('a generic request failure marks only that track unavailable', async () => {
    const report = await runMusic(
      [
        { musicId: 1, title: 'Boom', artists: ['A'] },
        { musicId: 2, title: 'Fine', artists: ['A'] },
      ],
      {
        client: {
          itunes: async (term) => {
            if (term.startsWith('Boom'))
              throw new Error('Request failed on 8 proxies')
            return []
          },
          musicbrainz: async () => [],
          caaFront: async () => undefined,
        },
        writer: {
          existingKeys: async () => new Set(),
          save: async (items) => items.length,
        },
        processed: await createProcessedSet(scratch()),
        dry: true,
        concurrency: 1,
      }
    )
    expect(report.unavailable).toBe(1)
    expect(report.noMatch).toBe(1)
  })
})
