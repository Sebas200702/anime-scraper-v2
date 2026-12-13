import { createProviderFetch } from '../video-providers/provider-proxy.js'
import type { PreviewHit } from './preview-match.js'
import { type PreviewSearchSource, searchPreviews } from './preview-search.js'
import type { MusicPreview, MusicPreviewProvider } from './preview-types.js'
import { artistSimilarity } from './similarity.js'
import type { MusicLookup } from './types.js'

const API_URL = 'https://api.deezer.com'

type Json = Record<string, unknown>
const asObject = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? (value as Json) : {}
const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

const toHits = (body: unknown): PreviewHit[] => {
  const hits: PreviewHit[] = []
  const data = asObject(body).data
  for (const raw of Array.isArray(data) ? data : []) {
    const item = asObject(raw)
    const previewUrl = asString(item.preview)
    const trackName = asString(item.title)
    if (!previewUrl || !trackName) continue
    const artworkUrl = asString(asObject(item.album).cover_medium)
    const seconds = Number(item.duration)
    hits.push({
      previewUrl,
      trackName,
      artistName: asString(asObject(item.artist).name) ?? '',
      ...(artworkUrl ? { artworkUrl } : {}),
      ...(Number.isFinite(seconds) && seconds > 0
        ? { durationMs: seconds * 1000 }
        : {}),
    })
  }
  return hits
}

/** Deezer public search (keyless). Errors can arrive as HTTP 200 envelopes. */
export class DeezerPreviewProvider
  implements MusicPreviewProvider, PreviewSearchSource
{
  readonly id = 'deezer'
  private readonly fetchFn: typeof fetch

  constructor(options: { readonly fetch?: typeof fetch } = {}) {
    this.fetchFn = options.fetch ?? createProviderFetch()
  }

  resolvePreview(lookup: MusicLookup): Promise<MusicPreview[]> {
    return searchPreviews(this, lookup)
  }

  private async getJson(url: URL, signal: AbortSignal): Promise<unknown> {
    const res = await this.fetchFn(url, { signal })
    if (!res.ok) throw new Error(`deezer answered ${res.status}`)
    return res.json()
  }

  async search(term: string, signal: AbortSignal): Promise<PreviewHit[]> {
    const url = new URL(`${API_URL}/search`)
    url.searchParams.set('q', term)
    url.searchParams.set('limit', '10')
    return toHits(await this.getJson(url, signal))
  }

  /** Top tracks of the best artist match; matched later by duration. */
  async artistTracks(
    lookup: MusicLookup,
    signal: AbortSignal
  ): Promise<PreviewHit[]> {
    const name = lookup.artists[0]
    if (!name) return []
    const found = new URL(`${API_URL}/search/artist`)
    found.searchParams.set('q', name)
    found.searchParams.set('limit', '5')
    const data = asObject(await this.getJson(found, signal)).data
    let artistId: number | undefined
    let best = 0
    for (const raw of Array.isArray(data) ? data : []) {
      const item = asObject(raw)
      const score = artistSimilarity(lookup.artists, asString(item.name) ?? '')
      if (score > best && Number.isInteger(item.id)) {
        best = score
        artistId = item.id as number
      }
    }
    if (artistId === undefined || best < 0.8) return []
    const top = new URL(`${API_URL}/artist/${artistId}/top`)
    top.searchParams.set('limit', '100')
    return toHits(await this.getJson(top, signal))
  }
}
