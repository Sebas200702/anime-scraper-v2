/** `images:duplicates`: fingerprint, decide, mark. Never deletes a row. */
import type { Entry, HashCache } from './cache.js'
import { type Mark, type MediaRow, planDuplicates } from './decide.js'
import { HostStopped } from './download.js'
import type { Fingerprint } from './hash.js'

export type Table = 'character' | 'staff' | 'artist'
export interface Entity {
  table: Table
  id: number
}

export interface DuplicateArgs {
  dry: boolean
  /** Entities; Infinity = all. */
  limit: number
}

export const parseDuplicateArgs = (argv: readonly string[]): DuplicateArgs => {
  const args = { dry: false, limit: Number.POSITIVE_INFINITY }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry') args.dry = true
    else if (argv[i] === '--limit') {
      args.limit = Number(argv[++i])
      if (!Number.isInteger(args.limit) || args.limit < 1)
        throw new Error('--limit needs a positive integer')
    } else throw new Error(`unknown flag ${argv[i]}`)
  }
  return args
}

export interface DuplicateDeps {
  /** In priority order, only entities with two or more images. */
  entities: () => Promise<Entity[]>
  rows: (table: Table, id: number) => Promise<MediaRow[]>
  cache: HashCache
  /** Downloads and fingerprints one URL. */
  load: (url: string) => Promise<Fingerprint>
  mark: (table: Table, marks: Mark[]) => Promise<Mark[]>
  save: (name: string, text: string) => Promise<void>
  log: (line: string) => void
}

/** Entities in flight; the per-host spacing is what limits the request rate. */
const PARALLEL = 16

export const undoMarks = (done: { table: Table; mark: Mark }[]): string =>
  done
    .map(
      ({ table, mark }) =>
        `UPDATE ${table}_media SET duplicate_of = NULL WHERE id = ${mark.id} AND duplicate_of = ${mark.keeper};\n`
    )
    .join('') || '-- nothing\n'

export const runDuplicates = async (
  args: DuplicateArgs,
  deps: DuplicateDeps
) => {
  const counts = { entities: 0, duplicates: 0, downloaded: 0, failed: 0 }
  const done: { table: Table; mark: Mark }[] = []
  const queue = (await deps.entities()).slice(0, args.limit)

  const entry = async (url: string): Promise<Entry | undefined> => {
    const known = deps.cache.get(url)
    if (known) return known
    try {
      const print = await deps.load(url)
      counts.downloaded++
      await deps.cache.put(url, print)
      return print
    } catch (error) {
      counts.failed++
      const message = error instanceof Error ? error.message : String(error)
      // A stopped host or a network fault is asked again on the next run.
      if (error instanceof HostStopped) return undefined
      if (/^HTTP 4|too large|unsupported|corrupt/i.test(message))
        await deps.cache.put(url, { error: message })
      return undefined
    }
  }

  const one = async ({ table, id }: Entity) => {
    const rows = await deps.rows(table, id)
    const prints = new Map<string, Fingerprint>()
    await Promise.all(
      rows.map(async (r) => {
        const found = await entry(r.src)
        if (found && !('error' in found)) prints.set(r.src, found)
      })
    )
    const marks = planDuplicates(rows, prints)
    counts.entities++
    counts.duplicates += marks.length
    if (!args.dry && marks.length) {
      const written = await deps.mark(table, marks)
      done.push(...written.map((mark) => ({ table, mark })))
      // Rewritten as the run goes, so a killed run can still be undone.
      await deps.save('undo-duplicates.sql', undoMarks(done))
    }
    if (counts.entities % 500 === 0) deps.log(JSON.stringify(counts))
  }

  let cursor = 0
  const worker = async () => {
    while (cursor < queue.length) await one(queue[cursor++]!)
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
  if (!args.dry) await deps.save('undo-duplicates.sql', undoMarks(done))
  await deps.save('report.json', JSON.stringify({ dry: args.dry, ...counts }))
  return counts
}
