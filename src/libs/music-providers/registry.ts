import type {
  MusicLookup,
  MusicSourceProvider,
  NormalizedMusicSource,
} from './types.js'

/** Default per-provider budget; AnimeThemes answers in a few seconds. */
export const DEFAULT_MUSIC_PROVIDER_DEADLINE_MS = 12_000

/**
 * `missing`: no such music row. `unresolvable`: the row exists but is not an
 * OP/ED or has no anime link, so no provider can look it up.
 */
export type MusicLookupResult =
  | { readonly status: 'found'; readonly lookup: MusicLookup }
  | { readonly status: 'missing' }
  | { readonly status: 'unresolvable' }

/** DB access, injected so tests can fake it. */
export interface MusicStore {
  loadLookup(musicId: number): Promise<MusicLookupResult>
  /** Upserts hits into `music_version` / `music_resolution`. */
  persist(
    musicId: number,
    sources: readonly NormalizedMusicSource[]
  ): Promise<void>
}

export interface MusicRegistryOptions {
  readonly providerDeadlineMs?: number
}

export interface ResolveMusicResult {
  readonly sources: readonly NormalizedMusicSource[]
  /** Ids of the providers that contributed at least one source. */
  readonly providers: readonly string[]
}

class MusicProviderDeadlineError extends Error {
  constructor(id: string, deadlineMs: number) {
    super(`music provider ${id} exceeded ${deadlineMs}ms`)
    this.name = 'MusicProviderDeadlineError'
  }
}

const withDeadline = <T>(
  id: string,
  deadlineMs: number,
  work: Promise<T>
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new MusicProviderDeadlineError(id, deadlineMs)),
      deadlineMs
    )
  })
  work.catch(() => undefined)
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer))
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const log = (
  level: 'info' | 'warn',
  event: string,
  fields: Record<string, unknown>
): void => {
  console[level](JSON.stringify({ scope: 'music-providers', event, ...fields }))
}

export class MusicProviderRegistry {
  readonly providers: readonly MusicSourceProvider[]
  private readonly store: MusicStore
  private readonly providerDeadlineMs: number

  constructor(
    providers: readonly MusicSourceProvider[],
    store: MusicStore,
    options: MusicRegistryOptions = {}
  ) {
    this.providers = [...providers]
    this.store = store
    this.providerDeadlineMs =
      options.providerDeadlineMs !== undefined && options.providerDeadlineMs > 0
        ? options.providerDeadlineMs
        : DEFAULT_MUSIC_PROVIDER_DEADLINE_MS
  }

  get providerIds(): readonly string[] {
    return this.providers.map((provider) => provider.id)
  }

  /** `null` when the music id does not exist. */
  async resolve(musicId: number): Promise<ResolveMusicResult | null> {
    const found = await this.store.loadLookup(musicId)
    if (found.status === 'missing') return null
    if (found.status === 'unresolvable') return { sources: [], providers: [] }
    const { lookup } = found

    const settled = await Promise.allSettled(
      this.providers.map(async (provider) => {
        const startedAt = Date.now()
        try {
          const sources = await withDeadline(
            provider.id,
            this.providerDeadlineMs,
            Promise.resolve().then(() => provider.resolveMusic(lookup))
          )
          log('info', 'provider_done', {
            provider: provider.id,
            musicId,
            sources: sources.length,
            ms: Date.now() - startedAt,
          })
          return { id: provider.id, sources }
        } catch (error) {
          log('warn', 'provider_failed', {
            provider: provider.id,
            musicId,
            error: errorMessage(error),
            ms: Date.now() - startedAt,
          })
          throw error
        }
      })
    )

    const byKey = new Map<string, NormalizedMusicSource>()
    const contributing: string[] = []
    for (const entry of settled) {
      if (entry.status !== 'fulfilled') continue
      const { id, sources } = entry.value
      if (sources.length > 0) contributing.push(id)
      for (const source of sources) {
        const key = `${source.provider}\0${source.kind}\0${source.songId ?? ''}\0${source.resolution ?? ''}\0${source.audioUrl ?? ''}\0${source.videoUrl ?? ''}`
        if (!byKey.has(key)) byKey.set(key, source)
      }
    }
    const sources = Array.from(byKey.values())

    if (sources.length > 0) {
      try {
        await this.store.persist(musicId, sources)
      } catch (error) {
        log('warn', 'persist_failed', { musicId, error: errorMessage(error) })
      }
    }
    return { sources, providers: contributing }
  }
}
