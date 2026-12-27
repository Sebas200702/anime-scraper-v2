import type { SparqlClient } from '../../libs/images/wikidata/client.js'
/** Pass 1, the index alone; pass 2, Wikidata in batches. */
import {
  type About,
  NOTHING,
  aboutItems,
} from '../../libs/musicbrainz/about.js'
import type { MbArtist, Source } from '../../libs/musicbrainz/api.js'
import {
  type Artist,
  type Row,
  confirmedMatch,
  fillRow,
  loneAccepted,
  loneCandidate,
} from '../../libs/musicbrainz/decide.js'
import { wikidataIdOf } from '../../libs/musicbrainz/links.js'
import { identify } from '../../libs/musicbrainz/match.js'
import { wikidataDrafts } from '../../libs/musicbrainz/wikidata.js'
import { chunk } from '../../utils/chunk.js'
import { log } from './options.js'

export const localPass = async (
  artists: Artist[],
  source: Source
): Promise<Row[]> => {
  const rows: Row[] = []
  for (const artist of artists) {
    const { id, name, songs } = artist
    const match = await identify(artist, source)
    const by = match.status === 'confirmed' ? 'recording' : undefined
    rows.push({ id, name, songs, match, by, wikidataFacts: [] })
  }
  return rows
}

const itemOf = (artist: MbArtist) => wikidataIdOf(artist.relations ?? [])

const PARALLEL = 1

/** One batch of 200 at a time: other jobs share the address. */
const inBatches = async <T>(
  list: T[],
  run: (part: T[]) => Promise<void>
): Promise<void> => {
  const parts = chunk(list, 200)
  let done = 0
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let p = parts.shift(); p; p = parts.shift()) {
        await run(p)
        done += p.length
        log(`wikidata ${done}/${list.length}`)
      }
    })
  )
}

/**
 * Fills the rows confirmed so far, lone names included once their clue is
 * seen. Rows already filled are left as they are.
 */
export const wikidataPass = async (
  rows: Row[],
  artists: Map<number, Artist>,
  source: Source,
  sparql: Pick<SparqlClient, 'query'>
): Promise<Row[]> => {
  const open = await Promise.all(
    rows.map(async (row) => {
      const artist = artists.get(row.id) as Artist
      if (row.record) return null
      const only = loneCandidate(artist, row.match)
      const id =
        row.match.status === 'confirmed' ? row.match.artist.id : only?.id
      if (!id) return null
      const full = await source.artist(id)
      return { row, artist, only, full, item: itemOf(full) }
    })
  )
  const todo = open.filter((t) => t !== null)
  const about = new Map<string, About>()
  const drafts: Awaited<ReturnType<typeof wikidataDrafts>>[] = []
  await inBatches(todo, async (part) => {
    const items = part.flatMap((t) =>
      t.item ? [{ id: t.row.id, name: t.row.name, item: t.item }] : []
    )
    const found = await aboutItems(
      [...new Set(items.map((i) => i.item))],
      sparql
    )
    for (const [item, value] of found) about.set(item, value)
    drafts.push(await wikidataDrafts(items, sparql))
  })
  const draftOf = new Map(drafts.flatMap((d) => [...d.drafts]))
  const noLinks = new Set(drafts.flatMap((d) => [...d.noLinks]))

  const filled = new Map<number, Row>()
  for (const { row, artist, only, full, item } of todo) {
    const known = (item && about.get(item)) || NOTHING
    let decided = row
    if (row.match.status !== 'confirmed') {
      if (!only || !loneAccepted(artist, only, known)) continue
      decided = { ...row, match: confirmedMatch(only, []), by: 'lone' }
    }
    filled.set(
      row.id,
      fillRow(decided, artist, full, {
        draft: draftOf.get(row.id),
        noLinks: noLinks.has(row.id),
        inception: known.inception,
      })
    )
  }
  return rows.map((r) => filled.get(r.id) ?? r)
}
