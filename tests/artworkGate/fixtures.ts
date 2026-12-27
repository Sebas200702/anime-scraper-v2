import { createArtworkGate } from '../../src/libs/artworkGate/gate.js'
import type { AnimeContext } from '../../src/libs/artworkGate/types.js'
import type {
  AnimeInfo,
  Owner,
} from '../../src/libs/images/foreignArtwork/types.js'

export const anime = (
  malId: number,
  title: string,
  extra: Partial<AnimeInfo> = {}
): AnimeInfo => ({
  malId,
  title,
  titleEnglish: null,
  titleJapanese: null,
  synonyms: [],
  type: 'TV',
  year: 2016,
  members: 0,
  refTvdbId: null,
  ...extra,
})

export const owner = (
  key: string,
  name: string,
  extra: Partial<Owner> = {}
): Owner => {
  const [provider, kind, id] = key.split('-')
  return {
    provider: provider as Owner['provider'],
    kind: kind as Owner['kind'],
    id: Number(id),
    names: [name],
    year: 2016,
    endYear: null,
    genres: ['Animation'],
    language: 'ja',
    malIds: [],
    links: {},
    ...extra,
  }
}

/** A gate over in-memory anime and provider titles. */
export const gateOf = (
  contexts: AnimeContext[],
  owners: Owner[],
  calls: { lookups: string[]; loads: number[][]; logs: string[] } = {
    lookups: [],
    loads: [],
    logs: [],
  }
) =>
  createArtworkGate({
    loadContexts: async (ids) => {
      calls.loads.push(ids)
      return new Map(
        contexts
          .filter((c) => ids.includes(c.anime.malId))
          .map((c) => [c.anime.malId, c])
      )
    },
    loadOwner: async (provider, kind, id) => {
      calls.lookups.push(`${provider}-${kind}-${id}`)
      return (
        owners.find(
          (o) => o.provider === provider && o.kind === kind && o.id === id
        ) ?? null
      )
    },
    log: (line) => calls.logs.push(line),
  })
