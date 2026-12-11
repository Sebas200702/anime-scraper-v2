import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const CACHE_DIR = '.cache/images/wikidata'

/** Tiny JSON file store: one file per key under the source cache dir. */
export const createJsonStore = (dir = CACHE_DIR) => {
  const pathFor = (key: string) =>
    join(dir, `${key.replace(/[^\w.-]+/g, '_')}.json`)
  return {
    async get<T>(key: string): Promise<T | undefined> {
      const path = pathFor(key)
      if (!existsSync(path)) return undefined
      try {
        return JSON.parse(await readFile(path, 'utf8')) as T
      } catch {
        return undefined
      }
    },
    async set(key: string, value: unknown): Promise<void> {
      await mkdir(dir, { recursive: true })
      await writeFile(pathFor(key), JSON.stringify(value))
    },
  }
}

export type JsonStore = ReturnType<typeof createJsonStore>

/**
 * Resume marker: keys already handled by a real (non-dry) run. Dry runs never
 * write it, so a dry run followed by a real one still inserts from cache.
 */
export const createProcessedSet = async (store: JsonStore) => {
  const done = new Set((await store.get<string[]>('processed')) ?? [])
  return {
    has: (key: string) => done.has(key),
    add: (key: string) => void done.add(key),
    size: () => done.size,
    save: () => store.set('processed', [...done]),
  }
}

export type ProcessedSet = Awaited<ReturnType<typeof createProcessedSet>>
