/**
 * @module lyric-aligner/pipeline
 * One cut end to end: audio, transcript, alignment, translation.
 */
import { rm } from 'node:fs/promises'
import { type EngineTrace, runEngines } from './align-stage.js'
import { buildPrompt, whisperLanguage } from './asr/whisper-parse.js'
import { PermanentError, fetchWav } from './audio.js'
import type { AlignerConfig } from './config.js'
import type { Store } from './db/store.js'
import { detectLanguage, parseCutKey, sourceLines } from './lrc.js'
import { lyricsOutcome } from './lyrics-outcome.js'
import {
  type TranscriptLyricsMode,
  useTranscriptLyrics,
} from './transcript-lines.js'
import { transcriptOutcome } from './transcript-output.js'
import type { SongTranslator } from './translate/gemini-translate.js'
import type {
  Job,
  Outcome,
  Transcriber,
  TranscriptWord,
  Translator,
} from './types.js'

export interface ProcessDeps {
  config: AlignerConfig
  store: Pick<Store, 'lyrics' | 'audioUrl'>
  engines: Transcriber[]
  translator: Translator | null
  /** Whole-song translator (Gemini), tried before `translator`. */
  songTranslator?: SongTranslator | null
  /** Default `auto`: transcript lines when the lyrics explain < 50%. */
  transcriptLyrics?: TranscriptLyricsMode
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
  /** Where the stored lines came from. */
  source: 'lyrics' | 'transcript'
  transcript: TranscriptWord[]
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
    const base = {
      engine,
      explained: result.explained,
      matched: result.matched,
      words: result.words,
      transcript: result.transcript,
      trace,
    }
    const mode = deps.transcriptLyrics ?? 'auto'
    // `auto` trusts only the Gemini transcript; whisper-small text is noisy
    const trusted = mode !== 'auto' || engine === 'gemini'
    if (
      trusted &&
      result.transcript.length > 0 &&
      useTranscriptLyrics(mode, result.explained)
    ) {
      const outcome = await transcriptOutcome({
        words: result.transcript,
        title: lyrics.title,
        targets: config.translateLangs,
        durationMs: audio.durationMs,
        translator: deps.translator,
        song: deps.songTranslator,
        warn: deps.log,
      })
      return { outcome, source: 'transcript', ...base }
    }
    const outcome = await lyricsOutcome({
      result,
      alignThreshold: result.threshold,
      minMatched: config.minMatchedLines,
      mode: trusted ? mode : 'never',
      lyrics,
      texts,
      times,
      lang: language,
      targets: config.translateLangs,
      durationMs: audio.durationMs,
      translator: deps.translator,
      song: deps.songTranslator,
      warn: deps.log,
    })
    return { outcome, source: 'lyrics', ...base }
  } finally {
    await rm(audio.dir, { recursive: true, force: true })
  }
}
