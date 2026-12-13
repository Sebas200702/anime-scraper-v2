/**
 * @module lyric-aligner/pipeline
 * One cut end to end: audio, transcript, alignment, translation.
 */
import { rm } from 'node:fs/promises'
import { type EngineTrace, runEngines } from './align-stage.js'
import { buildPrompt, whisperLanguage } from './asr/whisper-parse.js'
import { PermanentError, fetchWav } from './audio.js'
import type { AlignerConfig } from './config.js'
import { buildOutput } from './cut-output.js'
import type { Store } from './db/store.js'
import {
  decideStatus,
  detectLanguage,
  parseCutKey,
  sourceLines,
} from './lrc.js'
import type { SongTranslator } from './translate/gemini-translate.js'
import type { Job, Outcome, Transcriber, Translator } from './types.js'

export interface ProcessDeps {
  config: AlignerConfig
  store: Pick<Store, 'lyrics' | 'audioUrl'>
  engines: Transcriber[]
  translator: Translator | null
  /** Whole-song translator (Gemini), tried before `translator`. */
  songTranslator?: SongTranslator | null
  fetchAudio?: typeof fetchWav
  log?: (message: string) => void
}

/** Outcome plus run details for CLI reports (never written to the DB). */
export interface ProcessResult {
  outcome: Outcome
  engine: string
  explained: number
  matched: number
  words: number
  trace: EngineTrace[]
}

/** Align one `version:<id>` cut and build the row to store. */
export async function processCut(
  job: Job,
  deps: ProcessDeps
): Promise<ProcessResult> {
  const { config, store } = deps
  const cut = parseCutKey(job.cutKey)
  if (!cut) throw new PermanentError(`unsupported cut key: ${job.cutKey}`)
  const lyrics = await store.lyrics(job.musicId)
  if (!lyrics) throw new PermanentError('no lyrics stored for this track')
  const { texts, times } = sourceLines(lyrics)
  if (texts.length === 0) throw new PermanentError('lyrics are empty')
  const url = await store.audioUrl(cut.versionId, job.musicId)
  if (!url) throw new PermanentError('no audio resolution for this cut')

  const language = detectLanguage(texts)
  const prompt = buildPrompt(lyrics.title ?? '', texts)
  const audio = await (deps.fetchAudio ?? fetchWav)(url, {
    maxMb: config.maxAudioMb,
    maxSeconds: config.maxAudioSeconds,
    timeoutS: config.downloadTimeoutS,
  })
  try {
    const { result, engine, trace } = await runEngines(
      config,
      deps.engines,
      audio.wav,
      (e) => ({
        texts,
        times,
        prompt,
        durationMs: audio.durationMs,
        language: e.name === 'whispercpp' ? whisperLanguage(texts) : language,
      }) // prettier-ignore
    )
    const status = decideStatus(
      result.confidence,
      result.matched,
      result.threshold,
      config.minMatchedLines
    )
    const lines =
      status === 'aligned'
        ? result.lines
        : texts.map((text, i) => ({ timeMs: 0, text, sourceIndex: i })) // prettier-ignore
    const out = await buildOutput({
      lines,
      lang: language,
      targets: config.translateLangs,
      lyrics,
      texts,
      times,
      translator: deps.translator,
      song: deps.songTranslator,
      warn: deps.log,
    }) // prettier-ignore
    return {
      outcome: {
        status,
        lines: out,
        confidence: result.confidence,
        durationMs: audio.durationMs,
      },
      engine,
      explained: result.explained,
      matched: result.matched,
      words: result.words,
      trace,
    }
  } finally {
    await rm(audio.dir, { recursive: true, force: true })
  }
}
