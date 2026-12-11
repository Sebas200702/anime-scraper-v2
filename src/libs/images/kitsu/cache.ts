import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

/** Caché de respuestas crudas en disco: hace la corrida reanudable. */
export const DEFAULT_CACHE_DIR = '.cache/images/kitsu'

export interface DiskCache {
  get: (kind: string, key: string) => Promise<string | null>
  set: (kind: string, key: string, body: string) => Promise<void>
}

const fileFor = (dir: string, kind: string, key: string) =>
  path.join(dir, kind, `${createHash('sha1').update(key).digest('hex')}.json`)

export const createDiskCache = (dir = DEFAULT_CACHE_DIR): DiskCache => ({
  async get(kind, key) {
    try {
      return await fs.readFile(fileFor(dir, kind, key), 'utf-8')
    } catch {
      return null
    }
  },
  async set(kind, key, body) {
    const file = fileFor(dir, kind, key)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, body)
  },
})
