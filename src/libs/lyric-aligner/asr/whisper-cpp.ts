/**
 * @module lyric-aligner/asr/whisper-cpp
 * whisper.cpp CLI backend: word timestamps, lyric-seeded prompt, one at a
 * time. The 16 kHz wav is band-limited and loudness-normalized first (vocals
 * sit in 120 Hz-6 kHz; this raised the share of ASR words explained by the
 * lyrics from ~80% to 91% on the pilot).
 */
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AlignerConfig } from '../config.js'
import { runProcess } from '../run-process.js'
import type { Transcriber, TranscriptWord } from '../types.js'
import { withLock } from './lock.js'
import { type WhisperPayload, parseWords } from './whisper-parse.js'

export const FILTER = 'highpass=f=120,lowpass=f=6000,loudnorm'
/** Below this share of lyric-explained ASR words: escalate / next engine. */
export const EXPLAINED_MIN = 0.6

/** Create the whisper.cpp transcriber from the config. */
export function createWhisperCpp(config: AlignerConfig): Transcriber {
  const large = config.whisperModelLarge
  const run = async (cmd: string[], timeoutS: number) => {
    const result = await withLock(() => runProcess(cmd, timeoutS), timeoutS)
    if (result.code !== 0) {
      throw new Error(`${cmd[0]} failed: ${result.stderr.slice(-200)}`)
    }
  }
  return {
    name: 'whispercpp',
    canEscalate: Boolean(large) && existsSync(large),
    async transcribe(wav, language, prompt, useLarge = false) {
      const model = useLarge && large ? large : config.whisperModel
      const dir = await mkdtemp(join(tmpdir(), 'whispercpp-'))
      try {
        const clean = join(dir, 'clean.wav')
        const out = join(dir, 'out')
        const filter = [
          'ffmpeg',
          '-nostdin',
          '-v',
          'error',
          '-y',
          '-i',
          wav,
          '-af',
          FILTER,
          '-ac',
          '1',
          '-ar',
          '16000',
          clean,
        ] // prettier-ignore
        await run(filter, 300)
        const cmd = [
          config.whisperCli,
          '-m',
          model,
          '-f',
          clean,
          '-t',
          String(config.whisperThreads),
          '-bs',
          String(config.whisperBeam),
          '-l',
          language,
          '-ml',
          '1',
          '-sow',
          '-ojf',
          '-of',
          out,
        ] // prettier-ignore
        if (prompt) cmd.push('--prompt', prompt)
        await run(cmd, config.whisperTimeoutS)
        const json = await readFile(`${out}.json`, 'latin1')
        return parseWords(
          JSON.parse(json) as WhisperPayload
        ) as TranscriptWord[]
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
  }
}
