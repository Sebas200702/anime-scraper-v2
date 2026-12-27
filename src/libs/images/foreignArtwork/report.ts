import { mkdir, writeFile } from 'node:fs/promises'
import type { Cause } from './cause.js'
import type { Catalogue } from './data.js'
import type { Finding } from './evaluate.js'
import { CACHE_DIR } from './ownerCache.js'

const disagrees = ({ verdict, refClass }: Finding) =>
  (verdict === 'foreign' && refClass === 'confirmed') ||
  ((verdict === 'match' || verdict === 'franchise') &&
    refClass === 'contradicted')

const entryOf = (
  catalogue: Catalogue,
  finding: Finding,
  cause: Cause | undefined
) => {
  const anime = catalogue.anime.get(finding.malId)
  const owner = finding.owner
  const sources: Record<string, number> = {}
  for (const row of finding.rows)
    sources[row.source] = (sources[row.source] ?? 0) + 1
  return {
    malId: finding.malId,
    title: anime?.title,
    type: anime?.type,
    year: anime?.year,
    members: anime?.members,
    sources,
    ownerKey: finding.key,
    ownerKind: owner?.kind ?? null,
    ownerId: owner?.id ?? null,
    ownerName: owner?.names[0] ?? null,
    ownerYear: owner?.year ?? null,
    ownerGenres: owner?.genres ?? [],
    ownerOverview: owner?.overview ?? null,
    storedId: finding.storedId,
    verdict: finding.verdict,
    reason: finding.reason ?? null,
    evidence: finding.evidence,
    level: finding.level ?? null,
    refClass: finding.refClass ?? null,
    // The public mappings and the owner verdict point different ways.
    disagrees: disagrees(finding),
    replacement: finding.replacement?.key ?? null,
    replacementSource: finding.replacement?.source ?? null,
    cause: cause?.cause ?? null,
    proven: cause?.proven ?? null,
    rows: finding.rows.length,
    mediaIds: finding.rows.map((row) => row.id),
  }
}

export type Entry = ReturnType<typeof entryOf>

const tally = (entries: Entry[], key: (entry: Entry) => string[]) => {
  const groups: Record<string, { anime: Set<number>; rows: number }> = {}
  for (const entry of entries)
    for (const name of key(entry)) {
      const group = (groups[name] ??= { anime: new Set(), rows: 0 })
      group.anime.add(entry.malId)
      group.rows += name.includes('/')
        ? (entry.sources[name.split('/')[1] as string] ?? 0)
        : entry.rows
    }
  return Object.fromEntries(
    Object.entries(groups)
      .sort()
      .map(([name, g]) => [name, { anime: g.anime.size, rows: g.rows }])
  )
}

export const writeReport = async (
  catalogue: Catalogue,
  findings: Finding[],
  causes: Map<Finding, Cause>,
  failedKeys: string[],
  episodes?: { summary: object; rows: object[] },
  outDir = CACHE_DIR
) => {
  const entries = findings
    .map((finding) => entryOf(catalogue, finding, causes.get(finding)))
    .sort((a, b) => (b.members ?? 0) - (a.members ?? 0) || a.malId - b.malId)
  const foreign = entries.filter((entry) => entry.verdict === 'foreign')
  const summary = {
    anime: new Set(entries.map((entry) => entry.malId)).size,
    findings: entries.length,
    byVerdict: tally(entries, (e) => [e.verdict]),
    byVerdictSource: tally(entries, (e) =>
      Object.keys(e.sources).map((source) => `${e.verdict}/${source}`)
    ),
    foreignReasons: tally(foreign, (e) => [e.reason ?? '?']),
    foreignCauses: tally(foreign, (e) => [
      `${e.cause} (${e.proven ? 'proven' : 'inferred'})`,
    ]),
    // Levels exist in keyless mode only.
    byLevel: tally(entries, (e) => (e.level ? [e.level] : [])),
    byLevelSource: tally(entries, (e) =>
      e.level
        ? Object.keys(e.sources).map((source) => `${e.level}/${source}`)
        : []
    ),
    disagreements: tally(
      entries.filter((e) => e.disagrees),
      (e) => [e.verdict]
    ),
    replaceable: tally(
      foreign.filter((e) => e.storedId),
      (e) => [e.replacement ? 'replacement-known' : 'null-only']
    ),
    episodeContamination: episodes?.summary ?? null,
    failedLookups: failedKeys,
  }
  await mkdir(outDir, { recursive: true })
  await writeFile(
    `${outDir}/report.json`,
    JSON.stringify(
      { summary, entries, episodes: episodes?.rows ?? [] },
      null,
      1
    )
  )
  const columns = [
    'malId',
    'title',
    'type',
    'year',
    'members',
    'ownerKey',
    'ownerName',
    'ownerYear',
    'storedId',
    'verdict',
    'reason',
    'cause',
    'proven',
    'rows',
    'evidence',
    'level',
    'refClass',
  ] as const
  const cell = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ')
  await writeFile(
    `${outDir}/report.tsv`,
    [
      columns.join('\t'),
      ...entries.map((e) => columns.map((c) => cell(e[c])).join('\t')),
    ].join('\n')
  )
  return summary
}
