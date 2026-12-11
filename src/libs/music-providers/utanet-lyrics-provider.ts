import { createProviderFetch } from '../video-providers/provider-proxy.js'
import type { LyricsCandidate, MusicLyricsProvider } from './lyrics-types.js'
import {
  MIN_TITLE_SIMILARITY,
  artistSimilarity,
  titleSimilarity,
} from './similarity.js'
import type { MusicLookup } from './types.js'

const BASE_URL = 'https://www.uta-net.com'
const REQUEST_TIMEOUT_MS = 8_000
// The WAF answers 403 to a User-Agent containing "(KHTML, like Gecko)".
const HEADERS = {
  'user-agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
}
const decode = (value: string): string =>
  value.replaceAll(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
const stripTags = (value: string): string =>
  decode(value.replaceAll(/<[^>]+>/g, ''))

interface SongRow {
  id: string
  title: string
  artist: string
}

const parseRows = (page: string): SongRow[] =>
  page.split(/<tr[\s>]/).flatMap((row) => {
    const match =
      /<a href="\/song\/(\d+)\/"[^>]*>\s*<span[^>]*songlist-title[^>]*>([\s\S]*?)<\/span>/.exec(
        row
      )
    if (!match) return []
    const artist = /<a href="\/artist\/\d+\/">([\s\S]*?)<\/a>/.exec(row)
    return [
      {
        id: match[1] ?? '',
        title: stripTags(match[2] ?? ''),
        artist: stripTags(artist?.[1] ?? ''),
      },
    ]
  })

const parseLyrics = (page: string): string | undefined => {
  const match = /id="kashi_area"[^>]*>([\s\S]*?)<\/div>/.exec(page)
  if (!match) return undefined
  const text = decode(
    (match[1] ?? '').replaceAll(/<br\s*\/?>/gi, '\n').replaceAll(/<[^>]+>/g, '')
  ).trim()
  return text === '' ? undefined : text
}

/** Uta-Net (Japanese): plain-text fallback, no timing. */
export class UtaNetLyricsProvider implements MusicLyricsProvider {
  readonly id = 'utanet'
  private readonly fetchFn: typeof fetch

  constructor(options: { readonly fetch?: typeof fetch } = {}) {
    this.fetchFn = options.fetch ?? createProviderFetch()
  }

  private async getHtml(url: URL): Promise<string> {
    const res = await this.fetchFn(url, {
      headers: HEADERS,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok)
      throw new Error(`utanet ${url.pathname} answered ${res.status}`)
    return res.text()
  }

  async resolveLyrics(lookup: MusicLookup): Promise<LyricsCandidate | null> {
    const search = new URL(`${BASE_URL}/search/`)
    search.searchParams.set('Keyword', lookup.title)
    search.searchParams.set('Aselect', '2')
    search.searchParams.set('Bselect', '3')
    let best: { row: SongRow; score: number; rank: number } | undefined
    for (const row of parseRows(await this.getHtml(search))) {
      const score = titleSimilarity(lookup.title, row.title)
      if (score < MIN_TITLE_SIMILARITY) continue
      const rank = score + artistSimilarity(lookup.artists, row.artist) * 0.01
      if (!best || rank > best.rank) best = { row, score, rank }
    }
    if (!best) return null
    const plain = parseLyrics(
      await this.getHtml(new URL(`${BASE_URL}/song/${best.row.id}/`))
    )
    return plain ? { source: this.id, plain, matchScore: best.score } : null
  }
}
