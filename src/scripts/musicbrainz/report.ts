/** Totals and a readable table of a dry run. */
import type { Row } from './plan.js'

const DATES = [
  'birthday',
  'death_date',
  'formed_date',
  'active_from',
  'active_to',
]

export const totalsOf = (rows: Row[]) => {
  const confirmed = rows.filter((r) => r.record)
  const count = (test: (r: Row) => boolean) => confirmed.filter(test).length
  const reasons: Record<string, number> = {}
  for (const { match } of rows)
    if (match.status !== 'confirmed') {
      const key = `${match.status}:${match.reason}`
      reasons[key] = (reasons[key] ?? 0) + 1
    }
  return {
    artists: rows.length,
    confirmed: confirmed.length,
    doubtful: rows.filter((r) => r.match.status === 'doubtful').length,
    notFound: rows.filter((r) => r.match.status === 'not-found').length,
    reasons,
    gain: {
      kind: count((r) => !!r.record?.columns.kind),
      country: count((r) => !!r.record?.columns.country),
      dates: count((r) => DATES.some((d) => d in (r.record?.columns ?? {}))),
      nameNative: count((r) => !!r.record?.columns.name_native),
      aliases: count(
        (r) =>
          !!r.record?.aliases.length ||
          r.wikidataFacts.some((f) => f.kind === 'alias')
      ),
      membersStored: count((r) => r.members.length > 0),
      membersInMusicBrainz: count(
        (r) => !!(r.record?.groups.length || r.record?.members.length)
      ),
      links: count((r) => !!r.record?.links.length),
      wikidataId: count((r) => !!r.record?.wikidataId),
      wikidataFacts: count((r) => r.wikidataFacts.length > 0),
    },
  }
}

const cell = (text: string) => text.replace(/\|/g, '/').replace(/\s+/g, ' ')

const detail = ({ match, record, wikidataFacts, members }: Row): string => {
  if (match.status === 'not-found') return match.reason
  if (match.status === 'doubtful')
    return `${match.reason}: ${match.candidates
      .slice(0, 4)
      .map((c) => `${c.name} [${c.id}]`)
      .join(', ')}`
  if (!record) return ''
  return [
    `${match.artist.name} https://musicbrainz.org/artist/${record.musicbrainzId}`,
    `song: ${match.songs.join(' / ')}`,
    ...Object.entries(record.columns).map(([k, v]) => `${k}=${v}`),
    record.aliases.length ? `aliases: ${record.aliases.join(', ')}` : '',
    record.links.length
      ? `links: ${record.links.map((l) => l.url).join(' ')}`
      : '',
    record.wikidataId ? `wikidata=${record.wikidataId}` : '',
    wikidataFacts.length ? `wikidata facts: ${wikidataFacts.length}` : '',
    members.length ? `members: ${JSON.stringify(members)}` : '',
  ]
    .filter(Boolean)
    .join('; ')
}

export const tableOf = (rows: Row[]): string =>
  [
    '| id | artist | our songs | result | detail |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map((r) =>
      [
        '',
        r.id,
        cell(r.name),
        cell(r.songs.slice(0, 3).join(' / ')),
        r.match.status,
        cell(detail(r)),
        '',
      ]
        .join(' | ')
        .trim()
    ),
    '',
  ].join('\n')
