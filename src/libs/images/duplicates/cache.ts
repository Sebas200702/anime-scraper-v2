/** Fingerprints by URL in an append-only JSONL file, so runs resume. */
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Fingerprint } from './hash.js'

export type Entry = Fingerprint | { error: string }

export interface HashCache {
  get: (url: string) => Entry | undefined
  put: (url: string, entry: Entry) => Promise<void>
}

export const openCache = async (path: string): Promise<HashCache> => {
  await mkdir(dirname(path), { recursive: true })
  const text = await readFile(path, 'utf8').catch(() => '')
  const known = new Map<string, Entry>()
  for (const line of text.split('\n')) {
    try {
      const { u, ...entry } = JSON.parse(line)
      known.set(u, entry as Entry)
    } catch {
      // Empty line, or the one a killed run left half written.
    }
  }
  let separator = text && !text.endsWith('\n') ? '\n' : ''
  return {
    get: (url) => known.get(url),
    put: async (url, entry) => {
      known.set(url, entry)
      const line = `${separator}${JSON.stringify({ u: url, ...entry })}\n`
      separator = ''
      await appendFile(path, line)
    },
  }
}
