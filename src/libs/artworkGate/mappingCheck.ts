/**
 * Whether the title an ani.zip mapping points to is the anime, for callers
 * that must keep working without the providers (the playback server may have
 * no TVDB / TMDB key): only a `foreign` verdict blocks.
 */
import { CONFIG } from '../../config/config.js'
import { hasTmdbKey } from '../../services/tmdb.js'
import type { Provider } from '../images/foreignArtwork/types.js'
import { artworkGate } from './index.js'
import type { ArtworkGate } from './types.js'

export type MappingVerdict = 'confirmed' | 'foreign' | 'unchecked'

export type MappingCheck = (
  malId: number,
  payload: unknown
) => Promise<MappingVerdict>

export interface MappingCheckDeps {
  gate: ArtworkGate
  canCheck(provider: Provider): boolean
  log(line: string): void
}

/** A provider that was down is asked again after this long. */
const RETRY_MS = 3_600_000

/** TheTVDB first: ani.zip builds its episode list from it. */
const claimsOf = (payload: unknown) => {
  const mappings = (
    payload as { mappings?: Record<string, unknown> | null } | null
  )?.mappings
  return (
    [
      ['tvdb', Number(mappings?.thetvdb_id)],
      ['tmdb', Number(mappings?.themoviedb_id)],
    ] as [Provider, number][]
  ).filter(([, id]) => id > 0)
}

export const createMappingCheck = (deps: MappingCheckDeps): MappingCheck => {
  const cache = new Map<string, { verdict: MappingVerdict; until: number }>()
  const logged = new Set<string>()

  const decide = async (
    malId: number,
    claims: [Provider, number][]
  ): Promise<{ verdict: MappingVerdict; why: string }> => {
    let why = 'the mapping has no id'
    for (const [provider, id] of claims) {
      if (!deps.canCheck(provider)) {
        why = `no ${provider} key`
        continue
      }
      try {
        const result = await deps.gate.resolve(malId, provider, id)
        if (result.ok) return { verdict: 'confirmed', why: '' }
        // A `review` verdict is a doubt, not another title: episode data stays.
        if (result.owner && result.reason.startsWith('foreign:'))
          return {
            verdict: 'foreign',
            why: `${provider} ${id} is "${result.owner.names[0]}"`,
          }
        why = `${provider} ${id}: ${result.reason}`
      } catch (error) {
        why = error instanceof Error ? error.message : String(error)
      }
    }
    return { verdict: 'unchecked', why }
  }

  return async (malId, payload) => {
    const claims = claimsOf(payload)
    const key = `${malId}:${claims.join(';')}`
    const hit = cache.get(key)
    if (hit && hit.until > Date.now()) return hit.verdict
    const { verdict, why } = await decide(malId, claims)
    const until = verdict === 'unchecked' ? Date.now() + RETRY_MS : Infinity
    cache.set(key, { verdict, until })
    if (verdict !== 'confirmed' && !logged.has(key)) {
      logged.add(key)
      deps.log(
        verdict === 'foreign'
          ? `ani.zip episodes rejected: MAL ${malId}, ${why}`
          : `ani.zip episodes not checked: MAL ${malId}, ${why}`
      )
    }
    return verdict
  }
}

export const checkAnizipMapping = createMappingCheck({
  gate: artworkGate,
  canCheck: (provider) =>
    provider === 'tvdb' ? !!CONFIG.TVDB_API_KEY : hasTmdbKey(),
  log: (line) => console.warn(line),
})
