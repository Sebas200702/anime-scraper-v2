/**
 * What a stored image URL says about its owner. `guess` is a bare number that
 * only the artwork list of that series can confirm.
 */
export type ArtworkRef =
  | { provider: 'tmdb'; path: string }
  | {
      provider: 'tvdb'
      path: string
      kind: 'series' | 'movie' | 'season' | 'episode' | 'guess' | 'unknown'
      id: number | null
    }

type TvdbKind = Extract<ArtworkRef, { provider: 'tvdb' }>['kind']

const RULES: [RegExp, TvdbKind][] = [
  [/^v4\/movie\/(\d+)\//, 'movie'],
  [/^movies\/(\d+)\//, 'movie'],
  [/^v4\/series\/(\d+)\//, 'series'],
  [/^series\/(\d+)\//, 'series'],
  [/^v4\/season\/(\d+)\//, 'season'],
  [/^v4\/episode\/(\d+)\//, 'episode'],
  [/^episodes\/(\d+)\//, 'series'],
  [/^(?:fanart\/original|posters|seasons|seasonswide)\/(\d+)-/, 'series'],
  [/^graphical\/(\d+)-g/, 'series'],
  [/^blank\/(\d+)[-.]/, 'series'],
  [/^(?:[a-z/]+)\/(\d+)\.\w+$/, 'guess'],
]

export const parseArtworkUrl = (src: string): ArtworkRef | null => {
  const tmdb = src.match(/image\.tmdb\.org\/t\/p\/\w+(\/[^?]+)/)
  if (tmdb) return { provider: 'tmdb', path: tmdb[1] as string }
  const tvdb = src.match(/(?:thetvdb\.com)?\/banners\/([^?]+)/)
  if (!tvdb) return null
  const path = tvdb[1] as string
  for (const [pattern, kind] of RULES) {
    const found = path.match(pattern)
    if (found) return { provider: 'tvdb', path, kind, id: Number(found[1]) }
  }
  return { provider: 'tvdb', path, kind: 'unknown', id: null }
}
