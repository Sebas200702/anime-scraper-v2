/**
 * @module lyric-aligner/translate/cached
 * Per-(text, language pair) cache around any translator, optionally
 * persisted as JSON.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Translator } from '../types.js'

const key = (text: string, src: string, dst: string) =>
  createHash('sha1').update(`${src}>${dst}:${text}`).digest('hex')

/** String key/value cache, persisted as JSON when `path` is given. */
export interface JsonCache {
  get(key: string): string | undefined
  set(key: string, value: string): void
}

/** Open the JSON cache file at `path` (in memory only without a path). */
export function openJsonCache(path?: string): JsonCache {
  let cache: Record<string, string> = {}
  if (path && existsSync(path)) {
    try {
      cache = JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>
    } catch {
      cache = {}
    }
  }
  return {
    get: (key) => cache[key],
    set(key, value) {
      cache[key] = value
      if (!path) return
      try {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, JSON.stringify(cache))
      } catch {
        // best effort: a read-only cache path must not fail the run
      }
    },
  }
}

/** Wrap `inner`; each (line, src, dst) is translated once. */
export function createCachedTranslator(
  inner: Translator,
  path?: string | JsonCache
): Translator {
  const store = typeof path === 'object' ? path : openJsonCache(path)
  return {
    async translate(lines, src, dst) {
      const keys = lines.map((line) => key(line, src, dst))
      const todo = keys.flatMap((k, i) =>
        store.get(k) !== undefined ? [] : [i]
      )
      if (todo.length > 0) {
        const fresh = await inner.translate(
          todo.map((i) => lines[i] as string),
          src,
          dst
        )
        if (fresh.length !== todo.length)
          throw new Error('translation length mismatch')
        todo.forEach((i, n) => {
          store.set(keys[i] as string, fresh[n] as string)
        })
      }
      return keys.map((k) => store.get(k) as string)
    },
  }
}
