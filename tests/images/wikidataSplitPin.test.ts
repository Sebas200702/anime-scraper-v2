import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runWikidata } from '../../src/libs/images/wikidata/run.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../src/libs/images/wikidata/state.js'

describe('image command: split/skip behaviour is unchanged', () => {
  test('same query order, log lines, report and resume marks', async () => {
    const sizes: number[] = []
    const lines: string[] = []
    const client = {
      query: async (q: string) => {
        const n = (q.match(/"\d+"/g) ?? []).length
        sizes.push(n)
        if (n > 60 || q.includes('"1" ')) throw new Error('timed out')
        return { results: { bindings: [] } }
      },
    }
    const processed = await createProcessedSet(
      createJsonStore(mkdtempSync(join(tmpdir(), 'wd-pin-')))
    )
    const report = await runWikidata(
      { staff: Array.from({ length: 120 }, (_, i) => i + 1) },
      {
        client,
        writer: { existingKeys: async () => new Set(), save: async () => 0 },
        processed,
        dry: false,
        ids: { generatedAt: '', staff: {} },
        log: (l) => lines.push(l),
      }
    )
    expect(sizes).toEqual([120, 60, 60])
    expect(lines).toEqual([
      'staff: 120 ids failed, splitting',
      'staff: skipped chunk of 60 ids (Error: timed out)',
      'staff: 60 ids -> 0 on Wikidata',
    ])
    expect(report.kinds.staff).toMatchObject({ targets: 120, failedChunks: 1 })
    expect(processed.has('staff:1')).toBe(false)
    expect(processed.has('staff:61')).toBe(true)
  })
})
