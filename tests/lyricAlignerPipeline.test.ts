import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import {
  type ProcessDeps,
  processCut,
} from '../src/libs/lyric-aligner/pipeline.js'
import type {
  LyricsRecord,
  Transcriber,
  TranscriptWord,
} from '../src/libs/lyric-aligner/types.js'
import { LYRICS, sing } from './lyricAlignerFixtures.js'

const LRC = LYRICS.map(
  (t, i) => `[00:${String(i * 5).padStart(2, '0')}.00]${t}`
).join('\n')
const ZH = LYRICS.map(
  (_, i) => `[00:${String(i * 5).padStart(2, '0')}.00]中文第${i}行`
).join('\n')
const config = loadConfig({ LYRICS_DATABASE_URL: 'postgres://x' })

const engine = (
  name: 'whispercpp' | 'gemini',
  words: TranscriptWord[],
  canEscalate = false
): Transcriber => ({
  name,
  canEscalate,
  transcribe: async () => words,
}) // prettier-ignore

function deps(
  lyrics: LyricsRecord,
  engines: Transcriber[],
  calls: [string, string[]][] = []
): ProcessDeps {
  return {
    config,
    store: { lyrics: async () => lyrics, audioUrl: async () => 'http://audio' },
    engines,
    translator: {
      translate: async (lines, _src, dst) => {
        calls.push([dst, lines])
        return lines.map((x) => `${dst}:${x}`)
      },
    },
    fetchAudio: async () => ({
      wav: 'x.wav',
      durationMs: 30000,
      dir: mkdtempSync(join(tmpdir(), 'la-test-')),
    }),
  } // prettier-ignore
}
const job = { id: 1, musicId: 2, cutKey: 'version:7', attempts: 1 }

describe('processCut', () => {
  test('reordered cut translates only cut lines by sourceIndex', async () => {
    const calls: [string, string[]][] = []
    const lyrics = { lrc: LRC, plain: null, translationLrc: ZH, title: 'Song' }
    const { outcome, engine: used } = await processCut(
      job,
      deps(
        lyrics,
        [engine('whispercpp', sing([2, 3, 0, 1, 2, 3]).words)],
        calls
      )
    )
    expect(outcome.status).toBe('aligned')
    expect(used).toBe('whispercpp')
    expect(outcome.lines.map((x) => x.sourceIndex)).toEqual([2, 3, 0, 1, 2, 3])
    expect(outcome.lines[0]?.translation).toBe('中文第2行')
    expect(outcome.lines[4]?.translation).toBe(outcome.lines[0]?.translation)
    expect(outcome.lines[0]?.es).toBe(`es:${LYRICS[2]}`)
    expect(outcome.lines[0]?.es).toBe(outcome.lines[4]?.es)
    expect(outcome.lines[0]?.words).toHaveLength(7)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.[0]).toBe('es')
    expect([...(calls[0]?.[1] ?? [])].sort()).toEqual(
      [...LYRICS.slice(0, 4)].sort()
    )
    expect(Object.keys(outcome.lines[0] ?? {})).not.toContain('engine')
  })

  test('garbage ASR stays plain with every line at 0 ms', async () => {
    const junk = Array.from({ length: 30 }, (_, i) => ({
      text: ` zq${i}x`,
      start: i * 0.5,
      end: i * 0.5 + 0.4,
    }))
    const { outcome } = await processCut(
      job,
      deps({ lrc: LRC, plain: null, translationLrc: null, title: 'Song' }, [
        engine('whispercpp', junk),
      ])
    )
    expect(outcome.status).toBe('plain')
    expect(outcome.lines.map((x) => x.text)).toEqual(LYRICS)
    expect(new Set(outcome.lines.map((x) => x.timeMs))).toEqual(new Set([0]))
  })

  test('auto: a weak first engine falls back to the second, higher confidence wins', async () => {
    const junk = Array.from({ length: 30 }, (_, i) => ({
      text: ` zq${i}x`,
      start: i,
      end: i + 0.4,
    }))
    const lyrics = { lrc: LRC, plain: null, translationLrc: null, title: null }
    const res = await processCut(
      job,
      deps(lyrics, [
        engine('whispercpp', junk),
        engine('gemini', sing([0, 1, 2]).words),
      ])
    )
    expect(res.engine).toBe('gemini')
    expect(res.outcome.status).toBe('aligned')
    expect(res.trace.map((t) => t.engine)).toEqual(['whispercpp', 'gemini'])
  })

  test('first engine failing falls through; only engine failing throws', async () => {
    const boom: Transcriber = {
      name: 'whispercpp',
      canEscalate: false,
      transcribe: async () => {
        throw new Error('whisper died')
      },
    }
    const lyrics = { lrc: LRC, plain: null, translationLrc: null, title: null }
    const ok = await processCut(
      job,
      deps(lyrics, [boom, engine('gemini', sing([0, 1, 2]).words)])
    )
    expect(ok.engine).toBe('gemini')
    expect(ok.trace[0]?.error).toContain('whisper died')
    await expect(processCut(job, deps(lyrics, [boom]))).rejects.toThrow(
      'whisper died'
    )
  })

  test('missing lyrics and unsupported cut keys are permanent errors', async () => {
    const d = deps(
      { lrc: null, plain: '', translationLrc: null, title: null },
      []
    )
    await expect(processCut(job, d)).rejects.toThrow('lyrics are empty')
    await expect(
      processCut({ ...job, cutKey: 'episode:1:2:3' }, d)
    ).rejects.toThrow('unsupported')
  })
})
