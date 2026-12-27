/** Totals and a readable table of the rows resolved so far. */
import type { Row } from '../../libs/musicbrainz/resolve.js'

const DATES = [
  'birthday',
  'death_date',
  'formed_date',
  'active_from',
  'active_to',
]

/** Members between artists whose identity is established, both ways. */
export const membersOf = (rows: Row[]) => {
  const ours = new Map(
    rows.flatMap((r) => (r.record ? [[r.record.musicbrainzId, r.id]] : []))
  )
  const out = new Map<string, { group: number; member: number }>()
  const pair = (group?: number, member?: number) => {
    if (group && member && group !== member)
      out.set(`${group}|${member}`, { group, member })
  }
  for (const { id, record } of rows) {
    for (const g of record?.groups ?? []) pair(ours.get(g), id)
    for (const m of record?.members ?? []) pair(id, ours.get(m))
  }
  return [...out.values()]
}

export const totalsOf = (rows: Row[]) => {
  const confirmed = rows.filter((r) => r.record)
  const count = (test: (r: Row) => boolean) => confirmed.filter(test).length
  const reasons: Record<string, number> = {}
  const by: Record<string, number> = {}
  for (const { match, by: how } of rows) {
    if (match.status === 'confirmed') by[how ?? ''] = (by[how ?? ''] ?? 0) + 1
    else {
      const key = `${match.status}:${match.reason}`
      reasons[key] = (reasons[key] ?? 0) + 1
    }
  }
  const ids = confirmed.map((r) => r.record?.musicbrainzId)
  return {
    artists: rows.length,
    confirmed: confirmed.length,
    by,
    doubtful: rows.filter((r) => r.match.status === 'doubtful').length,
    notFound: rows.filter((r) => r.match.status === 'not-found').length,
    reasons,
    gain: {
      country: count((r) => !!r.record?.columns.country),
      dates: count((r) => DATES.some((d) => d in (r.record?.columns ?? {}))),
      links: count((r) => !!r.record?.links.length),
      wikidataId: count((r) => !!r.record?.wikidataId),
      wikidataFacts: count((r) => r.wikidataFacts.length > 0),
      members: membersOf(rows).length,
      pictures: count((r) => !!r.picture),
    },
    /** Rows that resolve to one MusicBrainz artist: duplicates of ours. */
    sharedIds: ids.length - new Set(ids).size,
  }
}

const cell = (text: string) => text.replace(/\|/g, '/').replace(/\s+/g, ' ')

const detail = ({ match, record, by, source, wikidataFacts }: Row): string => {
  if (match.status === 'not-found') return match.reason
  if (match.status === 'doubtful')
    return `${match.reason}: ${match.candidates
      .slice(0, 4)
      .map((c) => `${c.name} [${c.id}]`)
      .join(', ')}`
  if (!record) return ''
  return [
    `${match.artist.name} https://musicbrainz.org/artist/${record.musicbrainzId}`,
    `by ${source ?? by}: ${match.songs.join(' / ')}`,
    ...Object.entries(record.columns).map(([k, v]) => `${k}=${v}`),
    record.aliases.length ? `aliases: ${record.aliases.join(', ')}` : '',
    record.links.map((l) => l.url).join(' '),
    record.wikidataId ? `wikidata=${record.wikidataId}` : '',
    wikidataFacts.length ? `wikidata facts: ${wikidataFacts.length}` : '',
  ]
    .filter(Boolean)
    .join('; ')
}

export const tableOf = (rows: Row[]): string =>
  [
    '| id | artist | our songs | result | detail |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.id} | ${cell(r.name)} | ${cell(r.songs.slice(0, 3).join(' / '))} | ${r.match.status} | ${cell(detail(r))} |`
    ),
    '',
  ].join('\n')
