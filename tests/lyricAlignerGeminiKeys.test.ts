import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  readGeminiKey,
  redact,
} from '../src/libs/lyric-aligner/asr/gemini-key.js'
import {
  parseGeminiWords,
  usageTokens,
} from '../src/libs/lyric-aligner/asr/gemini-parse.js'
import {
  GeminiError,
  GeminiUnavailable,
  resetGeminiState,
} from '../src/libs/lyric-aligner/asr/gemini.js'
import { makeEngines } from '../src/libs/lyric-aligner/asr/select.js'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import {
  ApiError,
  KEY,
  RESPONSE,
  harness,
} from './lyricAlignerGeminiHarness.js'

beforeEach(resetGeminiState)

describe('gemini backend: keys, caps, redaction', () => {
  test('missing key is unavailable and makes no call', async () => {
    const h = harness(() => RESPONSE, {
      GEMINI_API_KEY_FILE: '/nonexistent/key',
    })
    await expect(
      h.transcriber.transcribe('a.wav', '', '')
    ).rejects.toBeInstanceOf(GeminiUnavailable)
    expect(h.calls()).toBe(0)
    expect(() =>
      makeEngines(loadConfig({ LYRICS_DATABASE_URL: 'x' }), 'gemini', {
        env: { GEMINI_API_KEY_FILE: '/nonexistent/key' },
      })
    ).toThrow('no Gemini API key')
  })

  test('key file is read and trimmed; auto adds gemini only with a key', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'gk-')), 'key')
    writeFileSync(file, `  ${KEY}\n`)
    expect(readGeminiKey({ GEMINI_API_KEY_FILE: file })).toBe(KEY)
    const cfg = loadConfig({ LYRICS_DATABASE_URL: 'x' })
    expect(
      makeEngines(cfg, 'auto', { env: { GEMINI_API_KEY_FILE: file } }).map(
        (e) => e.name
      )
    ).toEqual(['whispercpp', 'gemini'])
    expect(
      makeEngines(cfg, 'auto', { env: { GEMINI_API_KEY_FILE: '/nope' } }).map(
        (e) => e.name
      )
    ).toEqual(['whispercpp'])
  })

  test('empty and malformed responses fail', async () => {
    const h = harness(() => ({ steps: [] }))
    await expect(h.transcriber.transcribe('a.wav', '', '')).rejects.toThrow(
      'no word timestamps'
    )
    expect(parseGeminiWords({})).toEqual([])
    expect(usageTokens({})).toEqual({})
  })

  test('call cap stops requests; min interval sleeps between calls', async () => {
    const capped = harness(() => RESPONSE, {
      GEMINI_API_KEY: KEY,
      GEMINI_MAX_CALLS: '1',
    })
    await capped.transcriber.transcribe('a.wav', '', '')
    await expect(
      capped.transcriber.transcribe('a.wav', '', '')
    ).rejects.toBeInstanceOf(GeminiUnavailable)
    resetGeminiState()
    const slow = harness(() => RESPONSE, {
      GEMINI_API_KEY: KEY,
      GEMINI_MIN_INTERVAL_S: '4',
    })
    await slow.transcriber.transcribe('a.wav', '', '')
    await slow.transcriber.transcribe('a.wav', '', '')
    expect(slow.sleeps.length).toBe(1)
    expect(slow.sleeps[0]).toBeGreaterThan(0)
  })

  test('the key never appears in errors or console output', async () => {
    const logged: string[] = []
    const spy = console.error
    console.error = (...args: unknown[]) => logged.push(args.join(' '))
    try {
      for (const failure of [
        new ApiError(500, KEY),
        new Error(`network ${KEY}`),
      ]) {
        const h = harness(() => failure)
        const error = await h.transcriber
          .transcribe('a.wav', '', '')
          .catch((e: Error) => e)
        expect(String((error as Error).message)).not.toContain(KEY)
        expect(String((error as Error).stack ?? '')).not.toContain(KEY)
      }
    } finally {
      console.error = spy
    }
    expect(logged.join('')).not.toContain(KEY)
    expect(redact(`x ${KEY} y`, '')).toBe('x *** y')
    expect(redact(`x ${KEY} y`, KEY)).toBe('x *** y')
  })
})
