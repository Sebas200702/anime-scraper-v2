/** `images:studios`: a logo for the studios that have none. */
import type { NewMedia } from '../../../types/index.js'
import { type Company, matchStudios } from './match.js'
import { undoSql } from './undo.js'

export interface StudioRow {
  producerId: number
  names: string[]
  anime: { animeId: number; tmdbId: number; movie: boolean }[]
}

export const parseStudioArgs = (argv: readonly string[]) => {
  const args = { dry: false }
  for (const flag of argv) {
    if (flag === '--dry') args.dry = true
    else throw new Error(`unknown flag ${flag}`)
  }
  return args
}

export interface StudioDeps {
  /** Studios with no logo and at least one anime with a TMDB id. */
  studios: () => Promise<StudioRow[]>
  companies: (tmdbId: number, movie: boolean) => Promise<Company[]>
  logo: (companyId: number) => Promise<string | null>
  excluded: ReadonlyMap<number, string>
  /** Doubtful matches accepted by eye, for that company only. */
  reviewed: ReadonlyMap<number, { companyId: number; reason: string }>
  write: (rows: NewMedia[]) => Promise<number>
  save: (name: string, text: string) => Promise<void>
}

export const runStudios = async (args: { dry: boolean }, deps: StudioDeps) => {
  const studios = []
  for (const s of await deps.studios()) {
    const works = []
    for (const a of s.anime)
      works.push({
        animeId: a.animeId,
        companies: await deps.companies(a.tmdbId, a.movie),
      })
    studios.push({ producerId: s.producerId, names: s.names, works })
  }
  const matches = matchStudios(studios)

  const rows = []
  const noLogo = []
  const doubtful = []
  for (const m of matches) {
    if (m.status === 'none') continue
    const src = await deps.logo(m.companyId)
    const accepted = deps.reviewed.get(m.producerId)?.companyId === m.companyId
    if (!src) noLogo.push(m)
    else if (m.status === 'doubtful' && !accepted) doubtful.push({ ...m, src })
    else if (!deps.excluded.has(m.producerId)) rows.push({ ...m, src })
  }
  const json = (value: unknown) => JSON.stringify(value, null, 1)
  await deps.save('rows.json', json(rows))
  await deps.save('doubtful.json', json(doubtful))
  await deps.save(
    'report.json',
    json({
      dry: args.dry,
      studios: studios.length,
      planned: rows.length,
      doubtful: doubtful.length,
      matchedWithoutLogo: noLogo,
      excluded: [...deps.excluded],
      reviewed: [...deps.reviewed],
      unmatched: matches.filter((m) => m.status === 'none'),
    })
  )
  const counts = {
    planned: rows.length,
    written: 0,
    doubtful: doubtful.length,
  }
  if (args.dry) return counts

  // The undo file is saved before the write: a crash must not lose it.
  await deps.save('undo.sql', undoSql(rows))
  counts.written = await deps.write(
    rows.map((r) => ({
      entityType: 'producer',
      entityId: r.producerId,
      mediaType: 'logo',
      src: r.src,
      size: null,
      source: 'tmdb',
    }))
  )
  return counts
}
