import { describe, expect, test } from 'bun:test'
import { compareLines, isBetter } from '../src/libs/lyric-aligner/report.js'
import { createCachedTranslator } from '../src/libs/lyric-aligner/translate/cached.js'
import {
  pairTranslation,
  scriptLang,
} from '../src/libs/lyric-aligner/translate/cut.js'
import { createHttpTranslator } from '../src/libs/lyric-aligner/translate/http.js'

describe('translation helpers', () => {
  test('scriptLang and pairing', () => {
    expect(scriptLang('没有人 没有人')).toBe('zh')
    expect(scriptLang('Nobody got you')).toBe('en')
    expect(scriptLang('さよなら')).toBeNull()
    expect(
      pairTranslation([1000, 9000], [{ timeMs: 1200, text: 'a' }])
    ).toEqual(['a', null])
  })

  test('cache translates each line once', async () => {
    const calls: string[][] = []
    const cached = createCachedTranslator({
      translate: async (l, _s, d) => {
        calls.push(l)
        return l.map((x) => `${d}:${x}`)
      },
    })
    await cached.translate(['a', 'b'], 'en', 'es')
    expect(await cached.translate(['b', 'a', 'c'], 'en', 'es')).toEqual([
      'es:b',
      'es:a',
      'es:c',
    ])
    expect(calls[1]).toEqual(['c'])
  })

  test('http translator pivots ja->en->es and retries joined text', async () => {
    const seen: [string, string][] = []
    const fake = (async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as {
        q: string | string[]
        source: string
        target: string
      }
      seen.push([body.source, body.target])
      const out = Array.isArray(body.q)
        ? body.q.map((x) => `${body.target}:${x}`)
        : `${body.target}:${body.q}`
      return new Response(JSON.stringify({ translatedText: out }))
    }) as unknown as typeof fetch
    const result = await createHttpTranslator('http://x/', '', fake).translate(
      ['a', 'b'],
      'ja',
      'es'
    )
    expect(seen).toEqual([
      ['ja', 'en'],
      ['en', 'es'],
    ])
    expect(result).toEqual(['es:en:a', 'es:en:b'])
  })
})

describe('report', () => {
  test('compare pairs by sourceIndex occurrence; better prefers aligned', () => {
    const a = [
      { timeMs: 1000, text: 'x', sourceIndex: 0 },
      { timeMs: 5000, text: 'y', sourceIndex: 1 },
    ]
    const b = [
      { timeMs: 1200, text: 'x', sourceIndex: 0 },
      { timeMs: 5900, text: 'y', sourceIndex: 1 },
    ]
    const c = compareLines(a, b)
    expect([c.paired, c.medianAbsDiffMs, c.maxAbsDiffMs]).toEqual([2, 900, 900])
    expect(
      isBetter(
        { status: 'aligned', confidence: 0.5 },
        { status: 'plain', confidence: 0.9 }
      )
    ).toBe(true)
    expect(
      isBetter(
        { status: 'aligned', confidence: 0.5 },
        { status: 'aligned', confidence: 0.6 }
      )
    ).toBe(false)
  })
})
