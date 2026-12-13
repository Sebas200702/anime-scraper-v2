/**
 * @module lyric-aligner/config
 * Aligner settings read from the environment. Secrets never live here: the
 * Gemini key is read lazily by `asr/gemini-key.ts`.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

export type EngineChoice = 'whispercpp' | 'gemini' | 'auto'

export interface AlignerConfig {
  databaseUrl: string
  engine: EngineChoice
  alignThreshold: number
  minMatchedLines: number
  maxAttempts: number
  retryDelayS: number
  pollMinS: number
  pollMaxS: number
  /** Songs per local day the worker may process; 0 = unlimited. */
  dailyMax: number
  budgetFile: string
  /** Songs per local day the lyrics prefetch may request; 0 = unlimited. */
  prefetchDailyMax: number
  prefetchBudgetFile: string
  prefetchStateFile: string
  whisperCli: string
  whisperModel: string
  whisperModelLarge: string
  whisperThreads: number
  whisperBeam: number
  whisperTimeoutS: number
  maxAudioMb: number
  maxAudioSeconds: number
  downloadTimeoutS: number
  translateUrl: string
  translateApiKey: string
  translateCache: string
  translateLangs: string[]
}

type Env = Record<string, string | undefined>

export const CACHE_DIR = join(homedir(), '.cache', 'opencode-voice')

function num(env: Env, name: string, fallback: number): number {
  const parsed = Number(env[name])
  return env[name] && Number.isFinite(parsed) ? parsed : fallback
}

/** Build the config; `LYRICS_DATABASE_URL` wins over `DATABASE_URL`. */
export function loadConfig(env: Env = process.env): AlignerConfig {
  const databaseUrl = (env.LYRICS_DATABASE_URL ?? env.DATABASE_URL ?? '').trim()
  if (!databaseUrl)
    throw new Error('LYRICS_DATABASE_URL or DATABASE_URL is required')
  const engine = (env.LYRICS_ENGINE ?? 'auto').trim().toLowerCase()
  return {
    databaseUrl,
    engine: ['whispercpp', 'gemini', 'auto'].includes(engine)
      ? (engine as EngineChoice)
      : 'auto',
    alignThreshold: num(env, 'ALIGN_THRESHOLD_GLOBAL', 0.55),
    minMatchedLines: num(env, 'MIN_MATCHED_LINES', 3),
    maxAttempts: num(env, 'MAX_ATTEMPTS', 3),
    retryDelayS: num(env, 'RETRY_DELAY_S', 120),
    pollMinS: num(env, 'POLL_MIN_S', 5),
    pollMaxS: num(env, 'POLL_MAX_S', 60),
    dailyMax: Math.max(0, Math.floor(num(env, 'LYRICS_DAILY_MAX', 60))),
    budgetFile:
      env.LYRICS_BUDGET_FILE || join(CACHE_DIR, 'lyrics-daily-budget.json'),
    prefetchDailyMax: Math.max(
      0,
      Math.floor(num(env, 'LYRICS_PREFETCH_DAILY_MAX', 150))
    ),
    prefetchBudgetFile: join(CACHE_DIR, 'lyrics-prefetch-budget.json'),
    prefetchStateFile: join(CACHE_DIR, 'lyrics-prefetch.json'),
    whisperCli:
      env.WHISPER_CLI_PATH ||
      join(CACHE_DIR, 'engines/whisper.cpp/linux-x64/whisper-cli'),
    whisperModel:
      env.WHISPER_MODEL_PATH || join(CACHE_DIR, 'models/ggml-small.bin'),
    whisperModelLarge: env.WHISPER_MODEL_PATH_LARGE ?? '',
    whisperThreads: num(env, 'WHISPER_THREADS', 2),
    whisperBeam: Math.max(num(env, 'WHISPER_BEAM_SIZE', 5), 5),
    whisperTimeoutS: num(env, 'WHISPER_TIMEOUT_S', 900),
    maxAudioMb: num(env, 'MAX_AUDIO_MB', 40),
    maxAudioSeconds: num(env, 'MAX_AUDIO_SECONDS', 300),
    downloadTimeoutS: num(env, 'DOWNLOAD_TIMEOUT_S', 60),
    translateUrl: (
      env.LYRICS_TRANSLATION_URL || 'http://127.0.0.1:5000'
    ).trim(),
    translateApiKey: (env.LYRICS_TRANSLATION_API_KEY ?? '').trim(),
    translateCache: (env.TRANSLATE_CACHE_PATH ?? '').trim(),
    translateLangs: (env.TRANSLATE_LANGS ?? 'es,en')
      .split(',')
      .map((lang) => lang.trim())
      .filter(Boolean),
  }
}
