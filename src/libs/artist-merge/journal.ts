/**
 * The undo file: one JSON line per event, synced before going on. `intent` is
 * written before a commit, `done` after it.
 */
import { open, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { UndoEntry } from '../../types/artistMerge.js'

export interface Journal {
  intent(entry: UndoEntry, xid: string): Promise<number>
  done(id: number): Promise<void>
  close(): Promise<void>
}

export const openJournal = async (path: string): Promise<Journal> => {
  const file = await open(path, 'a')
  const folder = await open(dirname(path), 'r')
  await folder.sync()
  await folder.close()
  let next = 0
  const append = async (line: object) => {
    await file.appendFile(`${JSON.stringify(line)}\n`)
    await file.sync()
  }
  return {
    async intent(entry, xid) {
      const id = next++
      await append({ type: 'intent', id, xid, entry })
      return id
    },
    done: (id) => append({ type: 'done', id }),
    close: () => file.close(),
  }
}

export interface Recorded {
  entry: UndoEntry
  xid: string
  done: boolean
}

/** A last line cut by a kill is an intent or a mark that never completed. */
export const readJournal = async (path: string): Promise<Recorded[]> => {
  const lines = (await readFile(path, 'utf8')).split('\n').filter(Boolean)
  const found = new Map<number, Recorded>()
  lines.forEach((text, i) => {
    let line: { type: string; id: number; xid: string; entry: UndoEntry }
    try {
      line = JSON.parse(text)
    } catch (error) {
      if (i === lines.length - 1) return
      throw error
    }
    if (line.type === 'intent')
      found.set(line.id, { entry: line.entry, xid: line.xid, done: false })
    else {
      const record = found.get(line.id)
      if (record) record.done = true
    }
  })
  return [...found.values()]
}
