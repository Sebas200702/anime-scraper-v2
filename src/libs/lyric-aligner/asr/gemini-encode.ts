/**
 * @module lyric-aligner/asr/gemini-encode
 * Audio encoding for the Gemini request (ffmpeg).
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '../run-process.js'
import { GeminiError } from './gemini-errors.js'

/** mp3 (or flac) mono 16 kHz via ffmpeg: small and accepted by the API. */
export async function encodeAudio(wav: string) {
  const dir = await mkdtemp(join(tmpdir(), 'gemini-'))
  try {
    for (const [ext, mime] of [
      ['mp3', 'audio/mp3'],
      ['flac', 'audio/flac'],
    ]) {
      const out = join(dir, `audio.${ext}`)
      const cmd = [
        'ffmpeg',
        '-nostdin',
        '-v',
        'error',
        '-y',
        '-i',
        wav,
        '-ac',
        '1',
        '-ar',
        '16000',
        out,
      ] // prettier-ignore
      if ((await runProcess(cmd, 300)).code === 0) {
        return {
          data: new Uint8Array(await readFile(out)),
          mime: mime as string,
        }
      }
    }
    throw new GeminiError('ffmpeg could not encode the audio')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
