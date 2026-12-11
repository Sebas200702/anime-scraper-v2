import { titleKey } from '../dedupe/normalize.js'
import type {
  AmbiguousTheme,
  Match,
  MatchResult,
  ParsedTheme,
  TrackRow,
} from './types.js'

const groupBy = <T>(items: T[], key: (item: T) => string): Map<string, T[]> => {
  const out = new Map<string, T[]>()
  for (const item of items) {
    const k = key(item)
    out.set(k, [...(out.get(k) ?? []), item])
  }
  return out
}

const BRACKETS = /[(（[【「『][^)）\]】」』]*[)）\]】」』]/gu

/** `titleKey` of the title without bracketed parts: "Song (日本語)" -> "song". */
const looseKey = (title: string | null): string =>
  titleKey((title ?? '').replace(BRACKETS, ' '))

const compatible = (track: TrackRow, theme: ParsedTheme): boolean => {
  const a = titleKey(track.title)
  const b = titleKey(theme.title)
  if (!a || !b) return false
  if (a === b) return true
  const la = looseKey(track.title)
  return la !== '' && la === looseKey(theme.title)
}

/**
 * Matches the themes AnimeThemes lists for one anime with our tracks on it.
 *
 * Pass 1: same type and same sequence, only when exactly one theme and one
 * track hold it AND their titles agree (`anime_music.sequence` comes from MAL
 * numbering and often disagrees with AnimeThemes: One Piece OP "Shinjidai"
 * sat on the sequence of an unrelated theme). Pass 2: same type and equal
 * `titleKey`; pass 3: same type and equal title without bracketed text. Title
 * passes pair only when unique in both directions. Anything else is ambiguous
 * or unmatched and is never written. Playable tracks take part (so a theme
 * they already cover is not handed to a sibling) but are never re-matched for
 * writing.
 */
export const matchAnime = (
  tracks: TrackRow[],
  themes: ParsedTheme[]
): MatchResult => {
  const pairs: { track: TrackRow; theme: ParsedTheme }[] = []
  let freeTracks = [...tracks]
  let freeThemes = [...themes]
  const take = (track: TrackRow, theme: ParsedTheme) => {
    pairs.push({ track, theme })
    freeTracks = freeTracks.filter((t) => t !== track)
    freeThemes = freeThemes.filter((t) => t !== theme)
  }

  // Pass 1: type + sequence, confirmed by the title.
  const seqThemes = groupBy(
    freeThemes.filter((t) => t.sequence !== null),
    (t) => `${t.type}:${t.sequence}`
  )
  const seqTracks = groupBy(
    freeTracks.filter((t) => t.sequence !== null),
    (t) => `${t.type}:${t.sequence}`
  )
  for (const [key, ts] of seqThemes) {
    const cs = seqTracks.get(key)
    const theme = ts[0]
    const track = cs?.[0]
    if (
      ts.length === 1 &&
      cs?.length === 1 &&
      theme &&
      track &&
      compatible(track, theme)
    ) {
      take(track, theme)
    }
  }

  // Passes 2 and 3: type + title key, unique both ways.
  const ambiguous: AmbiguousTheme[] = []
  const titlePass = (title: (t: string | null) => string) => {
    const keyOf = (type: string, text: string | null) => {
      const key = title(text)
      return key ? `${type}:${key}` : ''
    }
    const trackGroups = groupBy(
      freeTracks.filter((t) => keyOf(t.type, t.title)),
      (t) => keyOf(t.type, t.title)
    )
    const themeGroups = groupBy(
      freeThemes.filter((t) => keyOf(t.type, t.title)),
      (t) => keyOf(t.type, t.title)
    )
    for (const [key, ts] of themeGroups) {
      const cs = trackGroups.get(key)
      if (!cs) continue
      const theme = ts[0]
      const track = cs[0]
      if (ts.length === 1 && cs.length === 1 && theme && track) {
        take(track, theme)
      } else {
        for (const t of ts) {
          ambiguous.push({ theme: t, trackIds: cs.map((c) => c.id) })
        }
        const dropTracks = new Set(cs)
        const dropThemes = new Set(ts)
        freeTracks = freeTracks.filter((c) => !dropTracks.has(c))
        freeThemes = freeThemes.filter((t) => !dropThemes.has(t))
      }
    }
  }
  titlePass(titleKey)
  titlePass(looseKey)

  const matches: Match[] = pairs
    .filter((p) => !p.track.playable)
    .map((p) => ({
      trackId: p.track.id,
      animeId: p.track.animeId,
      theme: p.theme,
    }))
  return {
    matches,
    ambiguous,
    unmatchedThemes: freeThemes,
    unmatchedTracks: freeTracks.filter((t) => !t.playable),
    alreadyPlayable: pairs.filter((p) => p.track.playable).length,
  }
}
