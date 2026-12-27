import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCache } from '../../src/libs/images/duplicates/cache.js'
import { createFetcher } from '../../src/libs/images/duplicates/download.js'
import type { Fingerprint } from '../../src/libs/images/duplicates/hash.js'
import {
  type DuplicateDeps,
  parseDuplicateArgs,
  runDuplicates,
} from '../../src/libs/images/duplicates/run.js'

const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})
const file = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dup-'))
  dirs.push(dir)
  return join(dir, 'hashes.jsonl')
}
const print: Fingerprint = {
  w: 2,
  h: 3,
  ph: '0000000000000000',
  dh: '0000000000000000',
  rgb: Buffer.alloc(192, 1).toString('base64'),
}

describe('cache', () => {
  test('survives a restart and a cut last line', async () => {
    const path = await file()
    const first = await openCache(path)
    await first.put('a', print)
    await first.put('b', { error: 'HTTP 404' })
    await Bun.write(path, `${await Bun.file(path).text()}{"u":"c","w":`)
    const again = await openCache(path)
    expect([again.get('a'), again.get('b'), again.get('c')]).toEqual([
      print,
      { error: 'HTTP 404' },
      undefined,
    ])
  })
})

describe('createFetcher', () => {
  test('spaces requests of one host and stops it after repeated 429', async () => {
    let now = 0
    const starts: number[] = []
    let status = 200
    const get = createFetcher({
      now: () => now,
      sleep: async (ms) => void (now += ms),
      fetch: (async () => {
        starts.push(now)
        return new Response('x', { status, headers: { 'retry-after': '1' } })
      }) as unknown as typeof fetch,
      spacingMs: () => 200,
    })
    await get('https://a.example/1')
    await get('https://a.example/2')
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(200)
    status = 429
    await expect(get('https://a.example/3')).rejects.toThrow('429')
    await expect(get('https://a.example/4')).rejects.toThrow('stopped')
  })
})

describe('runDuplicates', () => {
  const deps = async (marked: unknown[], files = new Map<string, string>()) => {
    const cache = await openCache(await file())
    const out: DuplicateDeps = {
      entities: async () => [
        { table: 'character', id: 1 },
        { table: 'character', id: 2 },
      ],
      rows: async (_table, id) => [
        { id: id * 10, src: `h${id}a`, priority: 10, duplicateOf: null },
        { id: id * 10 + 1, src: `h${id}b`, priority: 20, duplicateOf: null },
      ],
      cache,
      load: async () => print,
      mark: async (table, pairs) => {
        marked.push([table, pairs])
        return pairs
      },
      save: async (name, text) => void files.set(name, text),
      log: () => {},
    }
    return out
  }
  test('parses flags', () => {
    expect(parseDuplicateArgs(['--dry', '--limit', '3'])).toEqual({
      dry: true,
      limit: 3,
    })
  })
  test('dry marks nothing and counts', async () => {
    const marked: unknown[] = []
    const out = await runDuplicates(
      parseDuplicateArgs(['--dry', '--limit', '1']),
      await deps(marked)
    )
    expect(marked).toEqual([])
    expect(out).toMatchObject({ entities: 1, duplicates: 1, downloaded: 2 })
  })
  test('marks and writes the undo', async () => {
    const marked: unknown[] = []
    const files = new Map<string, string>()
    await runDuplicates(parseDuplicateArgs([]), await deps(marked, files))
    expect(marked.length).toBe(2)
    expect(files.get('undo-duplicates.sql')).toContain(
      'UPDATE character_media SET duplicate_of = NULL WHERE id = 11 AND duplicate_of = 10;'
    )
  })
})
