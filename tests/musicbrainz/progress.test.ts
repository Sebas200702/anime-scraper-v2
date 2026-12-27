import { expect, test } from 'bun:test'
import { appendFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openResults } from '../../src/scripts/musicbrainz/results.js'

test('resumes after the rows written, a half line included', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'mb-')), 'results.jsonl')
  const first = await openResults(path)
  await first.add({ id: 1 })
  await appendFile(path, '{"id":2,"na')
  const again = await openResults(path)
  expect(again.rows.map((r) => r.id)).toEqual([1])
  await again.add({ id: 3 })
  expect((await openResults(path)).rows.map((r) => r.id)).toEqual([1, 3])
})
