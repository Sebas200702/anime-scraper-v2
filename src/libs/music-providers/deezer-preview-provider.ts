import { createProviderFetch } from '../video-providers/provider-proxy.js'
import {
  type PreviewHit,
  pickBestPreview,
  previewSearchTerm,
} from './preview-match.js'
import type { MusicPreview, MusicPreviewProvider } from './preview-types.js'
import type { MusicLookup } from './types.js'

const SEARCH_URL = 'https://api.deezer.com/search'
const REQUEST_TIMEOUT_MS = 8_000

type Json = Record<string, unknown>
const asObject = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? (value as Json) : {}
const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** Deezer public search (keyless). Errors can arrive as HTTP 200 envelopes. */
export class DeezerPreviewProvider implements MusicPreviewProvider {
  readonly id = 'deezer'
  private readonly fetchFn: typeof fetch

  constructor(options: { readonly fetch?: typeof fetch } = {}) {
    this.fetchFn = options.fetch ?? createProviderFetch()
  }

  async resolvePreview(lookup: MusicLookup): Promise<MusicPreview[]> {
    const url = new URL(SEARCH_URL)
    url.searchParams.set('q', previewSearchTerm(lookup))
    url.searchParams.set('limit', '10')
    const res = await this.fetchFn(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`deezer search answered ${res.status}`)
    const body = asObject(await res.json())
    const hits: PreviewHit[] = []
    for (const raw of Array.isArray(body.data) ? body.data : []) {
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
    return pickBestPreview(this.id, lookup, hits)
  }
}
