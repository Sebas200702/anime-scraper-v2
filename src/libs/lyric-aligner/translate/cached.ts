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

/** Wrap `inner`; each (line, src, dst) is translated once. */
export function createCachedTranslator(
  inner: Translator,
  path?: string
): Translator {
  let cache: Record<string, string> = {}
  if (path && existsSync(path)) {
    try {
      cache = JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>
    } catch {
      cache = {}
    }
  }
  const save = () => {
    if (!path) return
    try {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, JSON.stringify(cache))
    } catch {
      // best effort: a read-only cache path must not fail the run
    }
  }
  return {
    async translate(lines, src, dst) {
      const keys = lines.map((line) => key(line, src, dst))
      const todo = keys.flatMap((k, i) => (k in cache ? [] : [i]))
      if (todo.length > 0) {
        const fresh = await inner.translate(
          todo.map((i) => lines[i] as string),
          src,
          dst
        )
        if (fresh.length !== todo.length)
          throw new Error('translation length mismatch')
        todo.forEach((i, n) => {
          cache[keys[i] as string] = fresh[n] as string
        })
        save()
      }
      return keys.map((k) => cache[k] as string)
    },
  }
}
