import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Raw-response cache so reruns and resumes cost no requests. */
export const DEFAULT_CACHE_DIR = '.cache/images/anilist'

export const cacheKey = (query: string, variables: unknown): string =>
  createHash('sha1')
    .update(query)
    .update('\0')
    .update(JSON.stringify(variables ?? {}))
    .digest('hex')

export const readCached = async (
  dir: string,
  kind: string,
  key: string
): Promise<unknown | undefined> => {
  try {
    return JSON.parse(await readFile(join(dir, kind, `${key}.json`), 'utf8'))
  } catch {
    return undefined
  }
}

export const writeCached = async (
  dir: string,
  kind: string,
  key: string,
  payload: unknown
): Promise<void> => {
  const folder = join(dir, kind)
  await mkdir(folder, { recursive: true })
  const target = join(folder, `${key}.json`)
  const temp = `${target}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(payload))
  await rename(temp, target)
}
