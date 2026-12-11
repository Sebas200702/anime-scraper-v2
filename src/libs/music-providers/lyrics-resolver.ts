import type {
  LyricsCandidate,
  MusicLyricsProvider,
  ResolvedLyrics,
} from './lyrics-types.js'
import type { MusicLookupStore } from './preview-resolver.js'
import { settleProvider } from './run-provider.js'
import type { MusicLookup } from './types.js'

const DEFAULT_DEADLINE_MS = 10_000

export interface ResolveLyricsResult {
  readonly lyrics: ResolvedLyrics | null
}

/** Synced beats plain; the higher score wins inside each group. */
const rankCandidate = (candidate: LyricsCandidate): number =>
  (candidate.synced ? 1 : 0) + candidate.matchScore

const merge = (
  candidates: readonly LyricsCandidate[]
): ResolvedLyrics | null => {
  const [best] = [...candidates].sort(
    (a, b) => rankCandidate(b) - rankCandidate(a)
  )
  if (!best) return null
  const translation = candidates.find((c) => c.translation)?.translation
  return {
    source: best.source,
    synced: best.synced !== undefined,
    ...(best.synced ? { lrc: best.synced } : {}),
    ...(best.plain ? { plain: best.plain } : {}),
    ...(translation ? { translation } : {}),
    matchScore: best.matchScore,
  }
}

/**
 * Primary sources (NetEase, LRCLIB) race in parallel; the plain-text fallback
 * sources run only when no primary produced lyrics. No persistence here.
 */
export class MusicLyricsResolver {
  private readonly deadlineMs: number

  constructor(
    private readonly primary: readonly MusicLyricsProvider[],
    private readonly fallback: readonly MusicLyricsProvider[],
    private readonly store: MusicLookupStore,
    options: { readonly providerDeadlineMs?: number } = {}
  ) {
    this.deadlineMs = options.providerDeadlineMs ?? DEFAULT_DEADLINE_MS
  }

  private async collect(
    providers: readonly MusicLyricsProvider[],
    lookup: MusicLookup
  ): Promise<LyricsCandidate[]> {
    const settled = await Promise.all(
      providers.map((provider) =>
        settleProvider(provider.id, lookup.musicId, this.deadlineMs, () =>
          provider.resolveLyrics(lookup)
        )
      )
    )
    return settled.flatMap((candidate) => (candidate ? [candidate] : []))
  }

  /** `null` when the music id does not exist. */
  async resolve(musicId: number): Promise<ResolveLyricsResult | null> {
    const found = await this.store.loadLookup(musicId)
    if (found.status === 'missing') return null
    if (found.status === 'unresolvable') return { lyrics: null }
    let candidates = await this.collect(this.primary, found.lookup)
    if (candidates.length === 0) {
      candidates = await this.collect(this.fallback, found.lookup)
    }
    return { lyrics: merge(candidates) }
  }
}
