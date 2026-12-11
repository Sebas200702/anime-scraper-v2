import { describe, expect, test } from 'bun:test'
import { matchAnime } from '../src/libs/music/animethemesBackfill/match.js'
import type {
  ParsedTheme,
  TrackRow,
} from '../src/libs/music/animethemesBackfill/types.js'

const theme = (
  id: number,
  type: 'OP' | 'ED',
  sequence: number | null,
  title: string
): ParsedTheme => ({
  id,
  type,
  sequence,
  title,
  entries: [{ id: id * 10, version: 1, videos: [] }],
})
const track = (
  id: number,
  type: string,
  title: string,
  sequence: number | null = null,
  playable = false
): TrackRow => ({ id, animeId: 1, type, title, sequence, playable })

describe('matchAnime', () => {
  test('matches by type and sequence when the title agrees, resolving repeated titles', () => {
    const r = matchAnime(
      [track(1, 'OP', 'Song', 1), track(2, 'OP', 'Song', 2)],
      [theme(10, 'OP', 1, 'Song'), theme(11, 'OP', 2, 'Song')]
    )
    expect(r.matches.map((m) => [m.trackId, m.theme.id])).toEqual([
      [1, 10],
      [2, 11],
    ])
    expect(r.ambiguous).toEqual([])
  })

  test('same sequence with a different title is not a match (MAL numbering drifts)', () => {
    const r = matchAnime(
      [track(1, 'OP', 'Shinjidai (新時代)', 5)],
      [theme(10, 'OP', 5, 'Saikou Toutatsuten')]
    )
    expect(r.matches).toEqual([])
    expect(r.unmatchedTracks.map((t) => t.id)).toEqual([1])
    expect(r.unmatchedThemes.map((t) => t.id)).toEqual([10])
  })

  test('ignores bracketed text such as a native-script suffix when titles otherwise agree', () => {
    const r = matchAnime(
      [track(1, 'ED', 'Tenshi to Akuma (天使と悪魔; ANGEL & DEVIL)')],
      [theme(11, 'ED', null, 'Tenshi to Akuma')]
    )
    expect(r.matches.map((m) => [m.trackId, m.theme.id])).toEqual([[1, 11]])
  })

  test('falls back to normalized title equality (feat. suffix, case, symbols)', () => {
    const r = matchAnime(
      [track(1, 'ED', 'LOST IN PARADISE')],
      [theme(11, 'ED', null, 'Lost in Paradise feat. AKLO')]
    )
    expect(r.matches.map((m) => [m.trackId, m.theme.id])).toEqual([[1, 11]])
  })

  test('requires the same type', () => {
    const r = matchAnime(
      [track(1, 'OP', 'Song')],
      [theme(10, 'ED', null, 'Song')]
    )
    expect(r.matches).toEqual([])
    expect(r.unmatchedThemes.map((t) => t.id)).toEqual([10])
  })

  test('rejects ambiguous titles: two tracks for one theme', () => {
    const r = matchAnime(
      [track(1, 'OP', 'Song'), track(2, 'OP', 'song')],
      [theme(10, 'OP', null, 'Song')]
    )
    expect(r.matches).toEqual([])
    expect(r.ambiguous.map((a) => a.theme.id)).toEqual([10])
    expect(r.ambiguous[0]?.trackIds).toEqual([1, 2])
  })

  test('rejects ambiguous titles: two themes for one track', () => {
    const r = matchAnime(
      [track(1, 'OP', 'Song')],
      [theme(10, 'OP', null, 'Song'), theme(11, 'OP', null, 'Song')]
    )
    expect(r.matches).toEqual([])
    expect(r.ambiguous).toHaveLength(2)
  })

  test('rejects a duplicated sequence on either side', () => {
    const r = matchAnime(
      [track(1, 'OP', 'zzz', 1), track(2, 'OP', 'zzz', 1)],
      [theme(10, 'OP', 1, 'zzz')]
    )
    expect(r.matches).toEqual([])
  })

  test('a theme matching an already playable track is consumed, not reassigned', () => {
    const r = matchAnime(
      [track(1, 'OP', 'Song', null, true), track(2, 'OP', 'Song')],
      [theme(10, 'OP', null, 'Song')]
    )
    expect(r.matches).toEqual([])
    expect(r.ambiguous).toHaveLength(1)
  })

  test('does not match a playable track (nothing to backfill) but reports it as covered', () => {
    const r = matchAnime(
      [track(1, 'OP', 'Song', null, true)],
      [theme(10, 'OP', null, 'Song')]
    )
    expect(r.matches).toEqual([])
    expect(r.alreadyPlayable).toBe(1)
    expect(r.unmatchedThemes).toEqual([])
  })

  test('reports unmatched tracks and themes', () => {
    const r = matchAnime(
      [track(1, 'OP', 'Nope')],
      [theme(10, 'OP', null, 'Other')]
    )
    expect(r.unmatchedTracks.map((t) => t.id)).toEqual([1])
    expect(r.unmatchedThemes.map((t) => t.id)).toEqual([10])
  })
})
