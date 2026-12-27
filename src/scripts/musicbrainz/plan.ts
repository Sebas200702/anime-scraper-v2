import type { SparqlClient } from '../../libs/images/wikidata/client.js'
/** Identifies each artist and collects what a fill would add. Writes nothing. */
import type { MbArtist } from '../../libs/musicbrainz/api.js'
import { artistUrl } from '../../libs/musicbrainz/api.js'
import type { BrainzClient } from '../../libs/musicbrainz/client.js'
import { type Match, identify } from '../../libs/musicbrainz/match.js'
import { type Record_, recordOf } from '../../libs/musicbrainz/record.js'
import { wikidataDrafts } from '../../libs/musicbrainz/wikidata.js'
import type { Fact } from '../../types/entityFacts.js'
import type { Held } from './load.js'

export interface Row {
  id: number
  name: string
  songs: string[]
  match: Match
  record?: Record_
  wikidataFacts: Fact[]
  members: { group: number; member: number }[]
}

const isBlank = (v: unknown) => v === null || v === undefined || v === ''

export const planArtists = async (
  held: Held[],
  brainz: Pick<BrainzClient, 'get'>,
  sparql: Pick<SparqlClient, 'query'>,
  stored: Map<string, number>,
  log: (line: string) => void
): Promise<Row[]> => {
  const out: Row[] = []
  for (const [i, { id, name, songs }] of held.entries()) {
    const match = await identify({ id, name, songs }, brainz)
    const row: Row = {
      id,
      name,
      songs,
      match,
      wikidataFacts: [],
      members: [],
    }
    if (match.status === 'confirmed') {
      const full = await brainz.get<MbArtist>(artistUrl(match.artist.id))
      row.record = recordOf(name, full)
    }
    out.push(row)
    if ((i + 1) % 25 === 0) log(`${i + 1}/${held.length}`)
  }
  const { drafts, noLinks } = await wikidataDrafts(
    out.flatMap((r) =>
      r.record?.wikidataId
        ? [{ id: r.id, name: r.name, item: r.record.wikidataId }]
        : []
    ),
    sparql
  )
  // Members only between rows whose identity is established.
  const ours = new Map(stored)
  for (const r of out) if (r.record) ours.set(r.record.musicbrainzId, r.id)
  for (const row of out) {
    const { record } = row
    if (!record) continue
    const draft = drafts.get(row.id)
    if (noLinks.has(row.id)) record.links = []
    const current = held.find((h) => h.id === row.id)?.current ?? {}
    record.columns = Object.fromEntries(
      Object.entries({ ...draft?.columns, ...record.columns }).filter(
        ([column]) => isBlank(current[column])
      )
    )
    row.wikidataFacts = draft?.facts ?? []
    const pair = (group?: number, member?: number) =>
      group && member && group !== member ? [{ group, member }] : []
    row.members = [
      ...record.groups.flatMap((g) => pair(ours.get(g), row.id)),
      ...record.members.flatMap((m) => pair(row.id, ours.get(m))),
    ]
  }
  return out
}
