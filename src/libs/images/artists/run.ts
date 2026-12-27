/** `images:artists`: external ids, then images, then `artist.mal_id`. */
import type { NewMedia } from '../../../types/index.js'
import type { AtArtist } from './animethemes.js'
import { type StaffRow, planStaffLinks } from './link.js'
import { matchArtists } from './match.js'
import { type LoadedRow, foldMerged, groupWrites } from './merged.js'
import { type IdRow, type IdWrites, planIdWrites } from './plan.js'
import { buildReport } from './report.js'
import { undoIds, undoImages, undoLinks } from './undo.js'

export const STEPS = ['ids', 'images', 'links'] as const
export type Step = (typeof STEPS)[number]

export interface ArtistArgs {
  dry: boolean
  /** Rows written per step; Infinity = all. */
  limit: number
  refresh: boolean
  steps: Step[]
}

export const parseArtistArgs = (argv: readonly string[]): ArtistArgs => {
  const args: ArtistArgs = {
    dry: false,
    limit: Number.POSITIVE_INFINITY,
    refresh: false,
    steps: [...STEPS],
  }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--dry') args.dry = true
    else if (flag === '--refresh') args.refresh = true
    else if (flag === '--limit') {
      args.limit = Number(argv[++i])
      if (!Number.isInteger(args.limit) || args.limit < 1)
        throw new Error('--limit needs a positive integer')
    } else if (flag === '--step') {
      const step = STEPS.find((s) => s === argv[i + 1])
      if (!step) throw new Error(`--step is one of ${STEPS.join(', ')}`)
      args.steps = [step]
      i++
    } else throw new Error(`unknown flag ${flag}`)
  }
  return args
}

export interface Link {
  artistId: number
  malId: number
}

export interface ArtistDeps {
  at: () => Promise<AtArtist[]>
  artists: () => Promise<LoadedRow[]>
  staff: () => Promise<StaffRow[]>
  externalIds: () => Promise<Map<number, IdRow>>
  /** `artistId|src` of the rows already stored. */
  media: () => Promise<Set<string>>
  writeIds: (writes: IdWrites) => Promise<void>
  writeImages: (rows: NewMedia[]) => Promise<number>
  writeLinks: (links: Link[]) => Promise<Link[]>
  save: (name: string, text: string) => Promise<void>
  log: (line: string) => void
}

export const runArtists = async (args: ArtistArgs, deps: ArtistDeps) => {
  const at = await deps.at()
  if (!at.length) deps.log('no AnimeThemes cache: matching by staff only')
  const existing = await deps.externalIds()
  const folded = foldMerged(await deps.artists(), existing)
  const artists = folded.rows
  const staff = await deps.staff()
  const matches = matchArtists(artists, at)
  const stored = await deps.media()
  const writes = groupWrites(folded, matches, at, stored)

  const allIds = planIdWrites(writes.ids, existing)
  const ids: IdWrites = {
    inserts: allIds.inserts.slice(0, args.limit),
    updates: allIds.updates.slice(0, args.limit),
  }
  const images = writes.images.slice(0, args.limit)
  const plan = planStaffLinks(artists, staff, matches, at, folded.taken)
  const links = plan.links.slice(0, args.limit)

  const report = buildReport({ artists, staff, matches, at, plan, stored })
  const counts = {
    ids: ids.inserts.length + ids.updates.length,
    images: images.length,
    links: links.length,
  }
  await deps.save(
    'report.json',
    JSON.stringify(
      {
        dry: args.dry,
        planned: counts,
        merged: {
          brokenChains: folded.broken,
          idConflicts: writes.conflicts,
          malOnHiddenOnly: folded.malOnHidden,
        },
        ...report,
      },
      null,
      1
    )
  )
  if (args.dry) return counts

  const written = { ids: 0, images: 0, links: 0 }
  // The undo file is saved before the write: a crash must not lose it.
  if (args.steps.includes('ids')) {
    await deps.save('undo-ids.sql', undoIds(ids))
    await deps.writeIds(ids)
    written.ids = counts.ids
  }
  if (args.steps.includes('images')) {
    await deps.save(
      'undo-images.sql',
      undoImages(images.map((r) => ({ artistId: r.entityId, src: r.src })))
    )
    written.images = await deps.writeImages(images)
  }
  if (args.steps.includes('links')) {
    await deps.save('undo-links.sql', undoLinks(links))
    const done = await deps.writeLinks(links)
    await deps.save('undo-links.sql', undoLinks(done))
    await deps.save('filled-links.json', JSON.stringify(done))
    written.links = done.length
  }
  return written
}
