/**
 * @module lyric-aligner/align-stage
 * Transcribe + align one wav, escalating to a larger model when ASR is weak,
 * and choosing among several engines.
 */
import { alignGlobal } from './align-global.js'
import { EXPLAINED_MIN } from './asr/whisper-cpp.js'
import type { AlignerConfig } from './config.js'
import { decideStatus } from './lrc.js'
import type { AlignedLine, Transcriber, TranscriptWord } from './types.js'

export interface Aligned {
  lines: AlignedLine[]
  confidence: number
  matched: number
  threshold: number
  explained: number
  words: number
  /** The ASR words this result was aligned against. */
  transcript: TranscriptWord[]
}

export interface Source {
  texts: string[]
  times: number[]
  durationMs: number
  language: string
  prompt: string
}

/** Attempt log of one engine (for CLI reports). */
export interface EngineTrace {
  engine: string
  words: number
  ms: number
  error?: string
}

function align(
  config: AlignerConfig,
  src: Source,
  words: TranscriptWord[]
): Aligned {
  const result = alignGlobal(src.texts, src.times, words, src.durationMs)
  return {
    lines: result.lines,
    confidence: result.confidence,
    matched: result.cutWindow.length,
    threshold: config.alignThreshold,
    explained: result.explained,
    words: words.length,
    transcript: words,
  }
}

/** True when the result would be stored as `aligned`. */
export function isAligned(config: AlignerConfig, result: Aligned): boolean {
  return (
    decideStatus(
      result.confidence,
      result.matched,
      result.threshold,
      config.minMatchedLines
    ) === 'aligned'
  )
}

/** One engine: transcribe, align, escalate to the large model if weak. */
export async function transcribeAndAlign(
  config: AlignerConfig,
  engine: Transcriber,
  wav: string,
  src: Source
): Promise<Aligned> {
  const words = await engine.transcribe(wav, src.language, src.prompt)
  const result = align(config, src, words)
  if (result.explained >= EXPLAINED_MIN || !engine.canEscalate) return result
  const big = await engine.transcribe(wav, src.language, src.prompt, true)
  const better = align(config, src, big)
  return better.confidence >= result.confidence ? better : result
}

/**
 * Run engines in order. A later engine only runs after a failure or a weak
 * result (< 60% explained, or not `aligned`) and only wins on a higher
 * confidence.
 */
export async function runEngines(
  config: AlignerConfig,
  engines: Transcriber[],
  wav: string,
  src: (engine: Transcriber) => Source
): Promise<{ result: Aligned; engine: string; trace: EngineTrace[] }> {
  let best: { result: Aligned; engine: string } | null = null
  const trace: EngineTrace[] = []
  let lastError: unknown
  for (const engine of engines) {
    if (
      best &&
      best.result.explained >= EXPLAINED_MIN &&
      isAligned(config, best.result)
    )
      break
    const t0 = Date.now()
    try {
      const result = await transcribeAndAlign(config, engine, wav, src(engine))
      trace.push({
        engine: engine.name,
        words: result.words,
        ms: Date.now() - t0,
      })
      if (!best || result.confidence > best.result.confidence) {
        best = { result, engine: engine.name }
      }
    } catch (error) {
      lastError = error
      trace.push({
        engine: engine.name,
        words: 0,
        ms: Date.now() - t0,
        error: (error as Error).message.slice(0, 200),
      })
    }
  }
  if (!best)
    throw lastError instanceof Error
      ? lastError
      : new Error('no ASR engine succeeded')
  return { ...best, trace }
}
