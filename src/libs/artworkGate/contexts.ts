/** Anime and franchise titles of a batch: one query per relation level. */
import { type Catalogue, relatedAnime } from '../images/foreignArtwork/data.js'
import type { AnimeInfo } from '../images/foreignArtwork/types.js'
import type { AnimeContext } from './types.js'

/** Same depth `relatedAnime` walks. */
const DEPTH = 4

export interface ContextSource {
  /** Relations that touch any of the ids, "Character" links excluded. */
  relations(ids: number[]): Promise<{ a: number; b: number }[]>
  anime(ids: number[]): Promise<AnimeInfo[]>
}

export const buildContexts = async (
  malIds: number[],
  source: ContextSource
): Promise<Map<number, AnimeContext>> => {
  const related = new Map<number, number[]>()
  const link = (from: number, to: number) => {
    const list = related.get(from)
    if (list) list.push(to)
    else related.set(from, [to])
  }
  const seen = new Set(malIds)
  let frontier = [...seen]
  for (let level = 0; level < DEPTH && frontier.length > 0; level++) {
    const next: number[] = []
    for (const { a, b } of await source.relations(frontier)) {
      link(a, b)
      link(b, a)
      for (const id of [a, b])
        if (!seen.has(id)) {
          seen.add(id)
          next.push(id)
        }
    }
    frontier = next
  }
  const catalogue: Catalogue = {
    anime: new Map((await source.anime([...seen])).map((a) => [a.malId, a])),
    related,
    stored: new Map(),
    taskTmdb: new Map(),
    media: new Map(),
  }
  const contexts = new Map<number, AnimeContext>()
  for (const id of malIds) {
    const anime = catalogue.anime.get(id)
    if (anime) contexts.set(id, { anime, related: relatedAnime(catalogue, id) })
  }
  return contexts
}
