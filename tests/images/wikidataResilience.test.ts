import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSparqlClient } from '../../src/libs/images/wikidata/client.js'
import type { HttpGet } from '../../src/libs/images/wikidata/http.js'
import type { MediaWriter } from '../../src/libs/images/wikidata/media.js'
import {
  type IdsReport,
  runWikidata,
} from '../../src/libs/images/wikidata/run.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../src/libs/images/wikidata/state.js'

const scratch = () => createJsonStore(mkdtempSync(join(tmpdir(), 'wd-')))
const writer: MediaWriter = {
  existingKeys: async () => new Set(),
  save: async (items) => items.length,
}
const timeout = () => new Error('The operation timed out.')
const idsInQuery = (q: string) => (q.match(/"\d+"/g) ?? []).length

describe('wikidata resilience', () => {
  test('client retries a thrown timeout, then gives up after 3 tries', async () => {
    let calls = 0
    const http: HttpGet = async () => {
      calls++
      throw timeout()
    }
    const client = createSparqlClient({
      http,
      store: scratch(),
      gapMs: 0,
      wait: async () => {},
    })
    await expect(client.query('x')).rejects.toThrow('timed out')
    expect(calls).toBe(3)
  })

  test('a timing-out chunk is split, retried, skipped, and later phases still run', async () => {
    const seen: number[] = []
    const client = {
      query: async (q: string) => {
        const n = idsInQuery(q)
        seen.push(n)
        // staff chunks always time out; the anime phase answers.
        if (q.includes('P4084')) throw timeout()
        return { results: { bindings: [] } }
      },
    }
    const ids: IdsReport = { generatedAt: '', staff: {} }
    const processed = await createProcessedSet(scratch())
    const staff = Array.from({ length: 200 }, (_, i) => i + 1)
    const report = await runWikidata(
      { staff, anime: [1, 2, 3] },
      { client, writer, processed, dry: false, ids }
    )
    // 200 -> 100+100 -> 50+50 each, then no further split below 50.
    expect(seen.filter((n) => n === 200)).toHaveLength(1)
    expect(seen.filter((n) => n === 100)).toHaveLength(2)
    expect(seen.filter((n) => n === 50)).toHaveLength(4)
    expect(seen.filter((n) => n < 50 && n !== 3)).toHaveLength(0)
    expect(report.kinds.staff?.failedChunks).toBe(4)
    expect(report.kinds.anime?.failedChunks).toBe(0)
    expect(report.kinds.anime?.targets).toBe(3)
    expect(processed.has('staff:1')).toBe(false)
    expect(processed.has('anime:1')).toBe(true)
  })

  test('a half that succeeds after a split is processed', async () => {
    const client = {
      query: async (q: string) => {
        if (idsInQuery(q) > 100) throw timeout()
        return { results: { bindings: [] } }
      },
    }
    const processed = await createProcessedSet(scratch())
    const report = await runWikidata(
      { producer: Array.from({ length: 200 }, (_, i) => i + 1) },
      {
        client,
        writer,
        processed,
        dry: false,
        ids: { generatedAt: '', staff: {} },
      }
    )
    expect(report.kinds.producer?.failedChunks).toBe(0)
    expect(processed.has('producer:200')).toBe(true)
  })

  test('a non-timeout error (ban) still aborts the run', async () => {
    const client = {
      query: async () => {
        throw new Error('Wikidata refused the client (HTTP 403); stopping')
      },
    }
    await expect(
      runWikidata(
        { staff: [1] },
        {
          client,
          writer,
          processed: await createProcessedSet(scratch()),
          dry: false,
          ids: { generatedAt: '', staff: {} },
        }
      )
    ).rejects.toThrow('stopping')
  })
})
