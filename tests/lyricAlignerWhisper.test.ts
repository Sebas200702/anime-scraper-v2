import { describe, expect, test } from 'bun:test'
import { withLock } from '../src/libs/lyric-aligner/asr/lock.js'
import {
  buildPrompt,
  parseWords,
  whisperLanguage,
} from '../src/libs/lyric-aligner/asr/whisper-parse.js'
import { CLAIM_SQL, FINISH_SQL } from '../src/libs/lyric-aligner/db/sql.js'
import {
  decideStatus,
  detectLanguage,
  parseCutKey,
  parseLrc,
  parsePlain,
} from '../src/libs/lyric-aligner/lrc.js'
import { nextDelay, stateOnError } from '../src/libs/lyric-aligner/worker.js'

const seg = (text: string, from: number, to: number) => ({
  text,
  offsets: { from, to },
})
const bytes = (text: string) => Buffer.from(text).toString('latin1')

describe('whisper.cpp output', () => {
  test('skips markers and merges unspaced latin pieces', () => {
    const words = parseWords({
      transcription: [
        seg('', 0, 500),
        seg('[_BEG_]', 0, 0),
        seg(' Nob', 500, 700),
        seg('ody', 700, 900),
        seg(' got', 900, 1200),
        seg(' (music)', 1200, 1300),
      ],
    }) // prettier-ignore
    expect(words.map((w) => w.text)).toEqual(['Nobody', 'got'])
    expect([words[0]?.start, words[0]?.end]).toEqual([0.5, 0.9])
  })

  test('CJK pieces stay separate', () => {
    const words = parseWords({
      transcription: [seg(bytes('夜'), 0, 300), seg(bytes('に'), 300, 500)],
    })
    expect(words.map((w) => w.text)).toEqual(['夜', 'に'])
  })

  test('a character split across tokens is rejoined', () => {
    const raw = Buffer.from('夜')
    const half = [raw.subarray(0, 1), raw.subarray(1)].map((b) =>
      b.toString('latin1')
    )
    const words = parseWords({
      transcription: [
        seg(half[0] as string, 100, 200),
        seg(half[1] as string, 200, 400),
      ],
    })
    expect(words).toEqual([{ text: '夜', start: 0.1, end: 0.4 }])
  })

  test('language by script, prompt seeds title and first words', () => {
    expect(whisperLanguage(['夜に駆ける 沈むように'])).toBe('ja')
    expect(whisperLanguage(['안녕하세요 사랑해요'])).toBe('ko')
    expect(whisperLanguage(['我爱你中国的天空'])).toBe('zh')
    expect(whisperLanguage(['Nobody got you the way I do'])).toBe('en')
    expect(whisperLanguage(['¿Qué más? Canción de él, así'])).toBe('auto')
    expect(whisperLanguage([''])).toBe('auto')
    expect(buildPrompt('Nobody', ['one two three', 'four'], 3)).toBe(
      'Nobody. one two three'
    )
    expect(buildPrompt('', ['a b'])).toBe('a b')
  })

  test('lock serializes callers', async () => {
    const path = `${process.env.TMPDIR ?? '/tmp'}/lyric-lock-test-${process.pid}`
    const order: string[] = []
    const job = (name: string) =>
      withLock(
        async () => {
          order.push(`${name}-in`)
          await Bun.sleep(50)
          order.push(`${name}-out`)
        },
        10,
        path
      ) // prettier-ignore
    await Promise.all([job('a'), job('b')])
    expect(order[1]).toMatch(/-out$/)
  })
})

describe('lrc, status, queue', () => {
  test('parseLrc sorts, multi-stamps, drops metadata', () => {
    const lines = parseLrc(
      '[ar:x]\n[00:10.50]b\n[00:01.00][00:20.00]a\n[00:30.00]  \nnoise'
    )
    expect(lines).toEqual([
      { timeMs: 1000, text: 'a' },
      { timeMs: 10500, text: 'b' },
      { timeMs: 20000, text: 'a' },
    ])
    expect(parsePlain(' a \n\n b')).toEqual(['a', 'b'])
  })

  test('cut keys, language, status, retries, backoff', () => {
    expect(parseCutKey('version:15105')).toEqual({ versionId: 15105 })
    expect(parseCutKey('episode:1:2:3')).toBeNull()
    expect(detectLanguage(['hello world'])).toBe('en')
    expect(detectLanguage(['夜に駆ける'])).toBe('ja')
    expect(decideStatus(0.6, 3, 0.55, 3)).toBe('aligned')
    expect(decideStatus(0.5, 9, 0.55, 3)).toBe('plain')
    expect(decideStatus(0.9, 2, 0.55, 3)).toBe('plain')
    expect(stateOnError(1, 3, false)).toBe('pending')
    expect(stateOnError(3, 3, false)).toBe('failed')
    expect(stateOnError(1, 3, true)).toBe('failed')
    expect(nextDelay(5, false, 5, 60)).toBe(10)
    expect(nextDelay(40, false, 5, 60)).toBe(60)
    expect(nextDelay(40, true, 5, 60)).toBe(5)
  })

  test('claim serves most recently requested fresh cuts first, skip locked', () => {
    expect(CLAIM_SQL).toContain('ORDER BY (attempts > 0), updated_at DESC')
    expect(CLAIM_SQL).toContain('FOR UPDATE SKIP LOCKED')
    expect(FINISH_SQL).toContain('$3::jsonb')
  })
})
