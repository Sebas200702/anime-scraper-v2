/** `images:magazines`: the logo of each magazine, only as reviewed by eye. */
import type { Logo } from './commons.js'
import { undoSql } from './undo.js'

export interface Magazine {
  magazineId: number
  name: string
  qid: string
}

export type LogoRow = { magazineId: number } & Logo

export const parseMagazineArgs = (argv: readonly string[]) => {
  const args = { dry: false }
  for (const flag of argv) {
    if (flag === '--dry') args.dry = true
    else throw new Error(`unknown flag ${flag}`)
  }
  return args
}

export interface MagazineDeps {
  /** Magazines with a Wikidata id and no logo. */
  magazines: () => Promise<Magazine[]>
  files: (qids: string[]) => Promise<Map<string, string[]>>
  logos: (files: string[]) => Promise<Map<string, Logo>>
  /** magazine id -> the Commons file seen by eye as its own logo. */
  reviewed: ReadonlyMap<number, string>
  write: (rows: LogoRow[]) => Promise<number>
  save: (name: string, text: string) => Promise<void>
}

export const runMagazines = async (
  args: { dry: boolean },
  deps: MagazineDeps
) => {
  const magazines = await deps.magazines()
  const files = await deps.files(magazines.map((m) => m.qid))
  const accepted: (Magazine & { file: string })[] = []
  const unreviewed: (Magazine & { files: string[] })[] = []
  for (const m of magazines) {
    const found = files.get(m.qid)
    if (!found) continue
    const file = deps.reviewed.get(m.magazineId)
    if (file && found.includes(file)) accepted.push({ ...m, file })
    else unreviewed.push({ ...m, files: found })
  }
  const logos = await deps.logos(accepted.map((m) => m.file))
  const rows = accepted.flatMap((m) => {
    const logo = logos.get(m.file)
    return logo ? [{ name: m.name, magazineId: m.magazineId, ...logo }] : []
  })
  const json = (value: unknown) => JSON.stringify(value, null, 1)
  await deps.save('rows.json', json(rows))
  await deps.save('unreviewed.json', json(unreviewed))
  const counts = {
    planned: rows.length,
    written: 0,
    unreviewed: unreviewed.length,
  }
  await deps.save(
    'report.json',
    json({
      dry: args.dry,
      magazines: magazines.length,
      ...counts,
      withoutBitmap: accepted.filter((m) => !logos.has(m.file)),
    })
  )
  if (args.dry) return counts

  // The undo file is saved before the write: a crash must not lose it.
  await deps.save('undo.sql', undoSql(rows))
  counts.written = await deps.write(rows.map(({ name, ...row }) => row))
  return counts
}
