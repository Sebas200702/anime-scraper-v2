/** Finished artists, one JSON line each: what a stopped run resumes from. */
import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export const openResults = async <T extends { id: number }>(path: string) => {
  await mkdir(dirname(path), { recursive: true })
  const text = existsSync(path) ? await readFile(path, 'utf8') : ''
  const rows: T[] = []
  let broken = false
  for (const line of text.split('\n').filter(Boolean)) {
    try {
      rows.push(JSON.parse(line) as T)
    } catch {
      broken = true
    }
  }
  // A line cut by a stop is dropped before anything is appended to it.
  if (broken)
    await writeFile(path, rows.map((r) => `${JSON.stringify(r)}\n`).join(''))
  const done = new Set(rows.map((r) => r.id))
  return {
    rows,
    has: (id: number) => done.has(id),
    add: async (row: T) => {
      await appendFile(path, `${JSON.stringify(row)}\n`)
      rows.push(row)
      done.add(row.id)
    },
  }
}
