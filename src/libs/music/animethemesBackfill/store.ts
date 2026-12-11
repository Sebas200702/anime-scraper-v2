import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const CACHE_DIR = '.cache/music-animethemes'

/** Tiny JSON file store: one file per key under the cache dir. */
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

/** Anime already processed by a real run; dry runs never write it. */
export const createProcessedSet = async (store: JsonStore) => {
  const done = new Set((await store.get<number[]>('processed')) ?? [])
  return {
    has: (id: number) => done.has(id),
    add: (id: number) => void done.add(id),
    size: () => done.size,
    save: () => store.set('processed', [...done]),
  }
}

export type ProcessedSet = Awaited<ReturnType<typeof createProcessedSet>>
