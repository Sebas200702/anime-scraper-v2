import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import type { ProcessDeps } from '../src/libs/lyric-aligner/pipeline.js'
import type { Transcriber } from '../src/libs/lyric-aligner/types.js'
import { LYRICS } from './lyricAlignerFixtures.js'

export const w = (text: string, start: number, end = start + 0.4) => ({
  text: ` ${text}`,
  start,
  end,
})

export const config = loadConfig({ LYRICS_DATABASE_URL: 'postgres://x' })
export const LRC = LYRICS.map(
  (t, i) => `[00:${String(i * 5).padStart(2, '0')}.00]${t}`
).join('\n')
export const lyrics = {
  lrc: LRC,
  plain: null,
  translationLrc: 'x',
  title: 'Song',
}
export const other = Array.from({ length: 24 }, (_, i) =>
  w(`qzx${i % 5}k`, i * 0.5)
)
export const gemini = (words = other): Transcriber => ({
  name: 'gemini',
  canEscalate: false,
  transcribe: async () => words,
})

export function deps(
  over: Partial<ProcessDeps>,
  engines: Transcriber[]
): ProcessDeps {
  return {
    config,
    store: { lyrics: async () => lyrics, audioUrl: async () => 'http://a' },
    engines,
    translator: {
      translate: async (lines, _s, dst) => lines.map((x) => `${dst}:${x}`),
    },
    fetchAudio: async () => ({
      wav: 'x.wav',
      durationMs: 30000,
      dir: mkdtempSync(join(tmpdir(), 'la-test-')),
    }),
    ...over,
  }
}
export const job = { id: 1, musicId: 2, cutKey: 'version:7', attempts: 1 }
