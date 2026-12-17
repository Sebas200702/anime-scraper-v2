import type { MusicPreview, MusicPreviewProvider } from './preview-types.js'
import type { MusicStore } from './registry.js'
import { settleProvider } from './run-provider.js'

const DEFAULT_DEADLINE_MS = 10_000

export type MusicLookupStore = Pick<MusicStore, 'loadLookup'>

export interface ResolvePreviewResult {
  readonly previews: readonly MusicPreview[]
}

/** Runs every preview provider in parallel; failures drop only that provider. */
export class MusicPreviewResolver {
  private readonly deadlineMs: number

  constructor(
    private readonly providers: readonly MusicPreviewProvider[],
    private readonly store: MusicLookupStore,
    options: { readonly providerDeadlineMs?: number } = {}
  ) {
    this.deadlineMs = options.providerDeadlineMs ?? DEFAULT_DEADLINE_MS
  }

  /** `null` when the music id does not exist. */
  async resolve(musicId: number): Promise<ResolvePreviewResult | null> {
    const found = await this.store.loadLookup(musicId)
    if (found.status === 'missing') return null
    if (found.status === 'unresolvable') return { previews: [] }
    const settled = await Promise.all(
      this.providers.map((provider) =>
        settleProvider(provider.id, musicId, this.deadlineMs, () =>
          provider.resolvePreview(found.lookup)
        )
      )
    )
    const previews = settled
      .flatMap((list) => list ?? [])
      .sort((a, b) => b.matchScore - a.matchScore)
    return { previews }
  }
}
