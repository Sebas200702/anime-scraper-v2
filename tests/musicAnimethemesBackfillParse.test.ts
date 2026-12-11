import { describe, expect, test } from 'bun:test'
import { parseAnimeThemesResponse } from '../src/libs/music/animethemesBackfill/parse.js'
import batch from './fixtures/music/animethemes/batch.json' with {
  type: 'json',
}

describe('parseAnimeThemesResponse', () => {
  const parsed = parseAnimeThemesResponse(batch)

  test('keeps only anime with a MAL id and reads it from the resources', () => {
    expect(parsed.map((a) => a.malId)).toEqual([40748])
    expect(parsed[0]?.slug).toBe('jujutsu_kaisen')
  })

  test('keeps OP/ED themes only and normalizes type, title and sequence', () => {
    const themes = parsed[0]?.themes ?? []
    expect(themes.map((t) => [t.id, t.type, t.sequence, t.title])).toEqual([
      [500, 'OP', 1, 'Kaikai Kitan'],
      [501, 'ED', 1, 'LOST IN PARADISE feat. AKLO'],
    ])
  })

  test('builds entries with processor-compatible audio and video urls', () => {
    const entry = parsed[0]?.themes[0]?.entries[0]
    expect(entry?.id).toBe(9001)
    expect(entry?.version).toBe(1)
    expect(entry?.videos).toEqual([
      {
        id: 31001,
        resolution: '1080',
        audioUrl: 'https://a.animethemes.moe/JujutsuKaisen-OP1.ogg',
        videoUrl: 'https://v.animethemes.moe/JujutsuKaisen-OP1.webm',
      },
      {
        id: 31002,
        resolution: '720',
        audioUrl: 'https://a.animethemes.moe/JujutsuKaisen-OP1.ogg',
        videoUrl: 'https://v.animethemes.moe/JujutsuKaisen-OP1-NC.webm',
      },
    ])
  })

  test('uses the requested id when a single-anime response has no MAL resource', () => {
    const noMal = { anime: [(batch.anime as unknown[])[1]] }
    expect(parseAnimeThemesResponse(noMal, [99]).map((a) => a.malId)).toEqual([
      99,
    ])
    expect(parseAnimeThemesResponse(batch, [99]).map((a) => a.malId)).toEqual([
      40748,
    ])
  })

  test('tolerates malformed payloads', () => {
    expect(parseAnimeThemesResponse(null)).toEqual([])
    expect(parseAnimeThemesResponse({ anime: 'x' })).toEqual([])
  })
})
