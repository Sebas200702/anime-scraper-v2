import { createJsonStore } from '../anizip/state.js'
import type { Owner, OwnerKind, Provider } from './types.js'

export const CACHE_DIR = '.cache/images/foreign-artwork'

export interface OwnerRecord {
  /** `null`: the provider has no title with that id and kind. */
  owner: Owner | null
  /** Image paths of the title (see `parseArtworkUrl`). */
  files: string[]
  seasonIds?: number[]
}

export const ownerKey = (provider: Provider, kind: OwnerKind, id: number) =>
  `${provider}-${kind}-${id}`

const store = createJsonStore(`${CACHE_DIR}/owners`)
const failed = new Set<string>()

export const failedLookups = () => failed

export const readOwner = async (key: string): Promise<OwnerRecord | null> =>
  (await store.get<OwnerRecord>(key)) ?? null

/** Fetches every key not cached yet; a failed one stays uncached. */
export const fetchMissing = async (
  keys: Iterable<string>,
  load: (kind: OwnerKind, id: number) => Promise<OwnerRecord>,
  concurrency: number
) => {
  const queue: string[] = []
  for (const key of new Set(keys)) if (!(await readOwner(key))) queue.push(key)
  const total = queue.length
  let done = 0
  const worker = async () => {
    for (let key = queue.shift(); key; key = queue.shift()) {
      const [, kind, id] = key.split('-')
      try {
        await store.set(key, await load(kind as OwnerKind, Number(id)))
        failed.delete(key)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message.includes('keeps refusing')) throw error
        failed.add(key)
        console.warn(`${key}: ${message}`)
      }
      if (++done % 500 === 0) console.log(`  ${done}/${total} lookups`)
    }
  }
  if (total > 0) console.log(`fetching ${total} titles`)
  await Promise.all(Array.from({ length: concurrency }, worker))
}
