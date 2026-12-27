/**
 * Identity gate: provider art is stored only when the title that owns it is
 * the anime or the series of its franchise. TVDB and TMDB number series and
 * movies apart, so the kind the anime type implies is read first and the
 * other one counts only when the same check confirms it.
 */
import { isBorrowed } from '../images/artworkRefill/borrowed.js'
import { judge } from '../images/foreignArtwork/identity.js'
import type {
  Owner,
  OwnerKind,
  Provider,
} from '../images/foreignArtwork/types.js'
import { SkippedTaskError } from '../skippedTaskError.js'
import type {
  AnimeContext,
  ArtworkGate,
  GateDeps,
  Resolution,
} from './types.js'

const kindsFor = (provider: Provider, type: string | null): OwnerKind[] => {
  const kinds: OwnerKind[] = [provider === 'tvdb' ? 'series' : 'tv', 'movie']
  return type === 'Movie' ? kinds.reverse() : kinds
}

export const createArtworkGate = (deps: GateDeps): ArtworkGate => {
  const contexts = new Map<number, AnimeContext>()
  const owners = new Map<string, Promise<Owner | null>>()

  const prime = async (malIds: number[]) => {
    const missing = [...new Set(malIds)].filter((id) => !contexts.has(id))
    if (missing.length === 0) return
    for (const [id, context] of await deps.loadContexts(missing))
      contexts.set(id, context)
  }

  const read = (provider: Provider, kind: OwnerKind, id: number) => {
    const key = `${provider}-${kind}-${id}`
    let owner = owners.get(key)
    if (!owner) {
      owner = deps.loadOwner(provider, kind, id)
      owners.set(key, owner)
      owner.catch(() => owners.delete(key))
    }
    return owner
  }

  const check = async (
    malId: number,
    provider: Provider,
    id: number,
    only?: OwnerKind
  ): Promise<Resolution> => {
    await prime([malId])
    const context = contexts.get(malId)
    const kinds = only
      ? [only]
      : kindsFor(provider, context?.anime.type ?? null)
    let rejected: Resolution = {
      ok: false,
      kind: kinds[0] as OwnerKind,
      owner: null,
      reason: context ? 'no such title' : 'unknown anime',
    }
    if (!context) return rejected
    for (const kind of kinds) {
      const owner = await read(provider, kind, id)
      if (!owner) continue
      const judged = judge(context.anime, owner, context.related)
      if (judged.verdict === 'match' || judged.verdict === 'franchise')
        return {
          ok: true,
          kind,
          owner,
          verdict: judged.verdict,
          borrowed: isBorrowed({
            animeType: context.anime.type,
            kind,
            verdict: judged.verdict,
          }),
        }
      if (!rejected.owner)
        rejected = {
          ok: false,
          kind,
          owner,
          reason: `${judged.verdict}: ${judged.evidence}`,
        }
    }
    return rejected
  }

  const resolve = async (
    malId: number,
    provider: Provider,
    id: number,
    only?: OwnerKind
  ) => {
    const result = await check(malId, provider, id, only)
    if (!result.ok)
      deps.log(
        `artwork rejected: ${JSON.stringify({
          malId,
          provider,
          kind: result.kind,
          id,
          owner: result.owner?.names[0] ?? null,
          reason: result.reason,
        })}`
      )
    return result
  }

  const confirm: ArtworkGate['confirm'] = async (malId, provider, id) => {
    const result = await resolve(malId, provider, id)
    if (result.ok) return result
    throw new SkippedTaskError(
      `identity:${provider}:${result.kind}:${id}:${result.reason}`
    )
  }

  return {
    prime,
    resolve,
    confirm,
    require: async (malId, provider, id) =>
      (await confirm(malId, provider, id)).kind,
  }
}
