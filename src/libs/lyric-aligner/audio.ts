/**
 * @module lyric-aligner/audio
 * Download a cut and decode it to 16 kHz mono WAV (ffmpeg).
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from './run-process.js'

/** A failure that retrying cannot fix. */
export class PermanentError extends Error {}

/** Download `url` into memory, aborting past `maxBytes`. */
export async function download(
  url: string,
  maxBytes: number,
  timeoutS: number
): Promise<Uint8Array> {
  const response = await fetch(url, {
    headers: { 'user-agent': 'lyric-aligner' },
    signal: AbortSignal.timeout(timeoutS * 1000),
  })
  if (!response.ok)
    throw new Error(`audio download failed: HTTP ${response.status}`)
  const chunks: Uint8Array[] = []
  let written = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    written += chunk.length
    if (written > maxBytes)
      throw new PermanentError(`audio larger than ${maxBytes} bytes`)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** Duration in ms of a PCM WAV, walking RIFF chunks (ffmpeg adds LIST). */
export function wavDurationMs(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let rate = 0
  let frame = 0
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = String.fromCharCode(...bytes.subarray(at, at + 4))
    const size = view.getUint32(at + 4, true)
    if (id === 'fmt ') {
      rate = view.getUint32(at + 12, true)
      frame = view.getUint16(at + 20, true)
    } else if (id === 'data') {
      const length = Math.min(size, bytes.length - at - 8)
      return rate && frame ? Math.round((length / (rate * frame)) * 1000) : 0
    }
    at += 8 + size + (size % 2)
  }
  return 0
}

/** Download, decode to WAV in a fresh temp dir; the caller removes `dir`. */
export async function fetchWav(
  url: string,
  opts: { maxMb: number; maxSeconds: number; timeoutS: number }
): Promise<{ wav: string; durationMs: number; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'lyric-'))
  try {
    const raw = join(dir, 'source.bin')
    const wav = join(dir, 'cut.wav')
    await writeFile(
      raw,
      await download(url, opts.maxMb * 1024 * 1024, opts.timeoutS)
    )
    const cmd = [
      'ffmpeg',
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-i',
      raw,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-t',
      String(opts.maxSeconds),
      wav,
    ] // prettier-ignore
    const result = await runProcess(cmd, opts.timeoutS * 2)
    if (result.code !== 0)
      throw new PermanentError(`ffmpeg failed: ${result.stderr.slice(0, 200)}`)
    return { wav, durationMs: wavDurationMs(await readFile(wav)), dir }
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}
