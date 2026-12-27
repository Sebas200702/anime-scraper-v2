/** Reads the run directory and the snapshot, writes `load.sql`/`undo.sql`. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildFollowSql, buildFollowUndoSql } from './follow-merge.js'
import {
  type RunFiles,
  type Snapshot,
  buildLoadSql,
  buildUndoSql,
  selectImported,
} from './production.js'

const jsonl = async (path: string) =>
  (await readFile(path, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))

/** The undo files of a run list exactly the ids and images it wrote. */
export const readRun = async (dir: string): Promise<RunFiles> => {
  const ids = await readFile(join(dir, 'undo-ids.sql'), 'utf8')
  const images = await readFile(join(dir, 'undo-images.sql'), 'utf8')
  return {
    idArtists: (ids.match(/IN \(([^)]*)\)/)?.[1] ?? '').split(',').map(Number),
    images: [
      ...images.matchAll(
        /artist_id = (\d+) AND media_type = 'poster' AND src = '((?:[^']|'')*)'/g
      ),
    ].map((m) => ({
      artistId: Number(m[1]),
      src: m[2]!.replace(/''/g, "'"),
    })),
    links: JSON.parse(await readFile(join(dir, 'filled-links.json'), 'utf8')),
  }
}

export const exportProduction = async (runDir: string, outDir: string) => {
  const table = (name: string) =>
    jsonl(join(outDir, 'snapshot', `${name}.jsonl`))
  const snapshot: Snapshot = {
    artists: await table('artist'),
    ids: await table('artist_external_ids'),
    media: await table('artist_media'),
  }
  const data = selectImported(snapshot, await readRun(runDir))
  await mkdir(outDir, { recursive: true })
  const files = {
    'load.sql': buildLoadSql(data),
    'undo.sql': buildUndoSql(),
    'follow-merge.sql': buildFollowSql(),
    'follow-merge-undo.sql': buildFollowUndoSql(),
  }
  const sums: string[] = []
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(outDir, name), text)
    sums.push(`${createHash('sha256').update(text).digest('hex')}  ${name}`)
  }
  await writeFile(join(outDir, 'SHA256SUMS'), `${sums.join('\n')}\n`)
  return {
    ids: data.ids.length,
    images: data.images.length,
    links: data.links.length,
    sums,
  }
}
