import { createProviderFetch } from '../video-providers/provider-proxy.js'
import {
  type PreviewHit,
  pickBestPreview,
  previewSearchTerm,
} from './preview-match.js'
import type { MusicPreview, MusicPreviewProvider } from './preview-types.js'
import type { MusicLookup } from './types.js'

const SEARCH_URL = 'https://itunes.apple.com/search'
const REQUEST_TIMEOUT_MS = 8_000

type Json = Record<string, unknown>
const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** iTunes Search API (keyless). */
export class ItunesPreviewProvider implements MusicPreviewProvider {
  readonly id = 'itunes'
  private readonly fetchFn: typeof fetch

  constructor(options: { readonly fetch?: typeof fetch } = {}) {
    this.fetchFn = options.fetch ?? createProviderFetch()
  }

  async resolvePreview(lookup: MusicLookup): Promise<MusicPreview[]> {
    const url = new URL(SEARCH_URL)
    url.searchParams.set('term', previewSearchTerm(lookup))
    url.searchParams.set('media', 'music')
    url.searchParams.set('entity', 'song')
    url.searchParams.set('limit', '10')
    const res = await this.fetchFn(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`itunes search answered ${res.status}`)
    const body = (await res.json()) as { results?: unknown }
    const hits: PreviewHit[] = []
    for (const raw of Array.isArray(body.results) ? body.results : []) {
      const item = (raw ?? {}) as Json
      const previewUrl = asString(item.previewUrl)
      const trackName = asString(item.trackName)
      if (!previewUrl || !trackName) continue
      const artworkUrl = asString(item.artworkUrl100)
      const durationMs = Number(item.trackTimeMillis)
      hits.push({
        previewUrl,
        trackName,
        artistName: asString(item.artistName) ?? '',
        ...(artworkUrl ? { artworkUrl } : {}),
        ...(Number.isFinite(durationMs) && durationMs > 0
          ? { durationMs }
          : {}),
      })
    }
    return pickBestPreview(this.id, lookup, hits)
  }
}
