import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createReplay,
  readTranscript,
} from '../src/libs/lyric-aligner/asr/replay.js'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import {
  type ProcessDeps,
  processCut,
} from '../src/libs/lyric-aligner/pipeline.js'
import {
  TRANSCRIPT_CONFIDENCE,
  transcriptLines,
  useTranscriptLyrics,
} from '../src/libs/lyric-aligner/transcript-lines.js'
import type { Transcriber } from '../src/libs/lyric-aligner/types.js'
import { sing } from './lyricAlignerFixtures.js'
import { deps, gemini, job, w } from './lyricAlignerTranscriptHarness.js'

describe('transcriptLines', () => {
  test('splits on pauses and punctuation, keeps word times', () => {
    const lines = transcriptLines([
      w('hello', 0),
      w('there.', 0.5),
      w('again', 1.0),
      w('and', 1.4),
      w('far', 5),
    ])
    expect(lines.map((l) => l.text)).toEqual([
      'hello there.',
      'again and',
      'far',
    ])
    expect(lines[0]?.timeMs).toBe(0)
    expect(lines[0]?.endMs).toBe(900)
    expect(lines[0]?.words?.map((x) => x.startMs)).toEqual([0, 500])
    expect(lines.every((l) => l.confidence === TRANSCRIPT_CONFIDENCE)).toBe(
      true
    )
  })

  test('caps a run-on line by unit count and glues CJK without spaces', () => {
    const long = Array.from({ length: 30 }, (_, i) => w(`w${i}`, i * 0.3))
    expect(transcriptLines(long).length).toBeGreaterThan(1)
    const cjk = transcriptLines([w('君', 0), w('が', 0.4), w('いる', 0.8)])
    expect(cjk[0]?.text).toBe('君がいる')
    expect(transcriptLines([])).toEqual([])
  })

  test('useTranscriptLyrics follows the mode and the 50% bound', () => {
    expect(useTranscriptLyrics('auto', 0.49)).toBe(true)
    expect(useTranscriptLyrics('auto', 0.5)).toBe(false)
    expect(useTranscriptLyrics('never', 0)).toBe(false)
    expect(useTranscriptLyrics('always', 1)).toBe(true)
  })
})

describe('processCut transcript fallback', () => {
  test('auto + low match: lines are the sung text, no sourceIndex', async () => {
    const res = await processCut(job, deps({}, [gemini()]))
    expect(res.source).toBe('transcript')
    expect(res.outcome.status).toBe('aligned')
    expect(res.outcome.confidence).toBe(TRANSCRIPT_CONFIDENCE)
    const lines = res.outcome.lines
    expect(lines.length).toBeGreaterThan(0)
    expect(lines[0]?.text).toContain('qzx0k')
    expect(lines.some((l) => 'sourceIndex' in l)).toBe(false)
    expect(lines.some((l) => l.translation)).toBe(false)
    expect(lines[0]?.es).toBe(`es:${lines[0]?.text}`)
  })

  test('auto + good match keeps the lyric lines', async () => {
    const res = await processCut(
      job,
      deps({}, [gemini(sing([0, 1, 2, 3]).words)])
    )
    expect(res.source).toBe('lyrics')
    expect(res.outcome.lines.map((l) => l.sourceIndex)).toEqual([0, 1, 2, 3])
  })

  test('never keeps plain; whisper output is not trusted by auto', async () => {
    const never = await processCut(
      job,
      deps({ transcriptLyrics: 'never' }, [gemini()])
    )
    expect(never.source).toBe('lyrics')
    expect(never.outcome.status).toBe('plain')
    const whisper: Transcriber = { ...gemini(), name: 'whispercpp' }
    const auto = await processCut(job, deps({}, [whisper]))
    expect(auto.source).toBe('lyrics')
  })

  test('always uses the transcript even when the lyrics match', async () => {
    const res = await processCut(
      job,
      deps({ transcriptLyrics: 'always' }, [gemini(sing([0, 1, 2]).words)])
    )
    expect(res.source).toBe('transcript')
    expect(res.outcome.lines.length).toBeGreaterThan(0)
  })
})

describe('replay engine', () => {
  test('reads a saved transcript and replays it; rejects bad files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'la-replay-'))
    const good = join(dir, 'ok.json')
    writeFileSync(good, JSON.stringify([w('hi', 0)]))
    const words = readTranscript(good)
    expect(await createReplay(words).transcribe('x', 'ja', '')).toEqual(words)
    const bad = join(dir, 'bad.json')
    writeFileSync(bad, '[{"text":1}]')
    expect(() => readTranscript(bad)).toThrow('invalid transcript')
  })
})
