import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { extractChunks } from '../src/libs/miruro/miruro-extract.js'

const html = readFileSync(
  new URL('./fixtures/miruro/hxh-2011-info.html', import.meta.url),
  'utf-8'
)

describe('SvelteKit global name', () => {
  test('parses the same chunks when Miruro ships a new build hash', () => {
    const rebuilt = html.replaceAll('__sveltekit_jjd15k', '__sveltekit_1iy0fod')
    expect(rebuilt).not.toContain('__sveltekit_jjd15k')

    const before = extractChunks(html)
    const after = extractChunks(rebuilt)

    expect(after.size).toBeGreaterThan(0)
    expect(after).toEqual(before)
  })
})
