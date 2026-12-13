/**
 * @module lyric-aligner/asr/gemini-call
 * Quota guard shared by every Gemini request of the process: per-process call
 * cap (`GEMINI_MAX_CALLS`), minimum interval (`GEMINI_MIN_INTERVAL_S`) and
 * backoff retries on 429/5xx/network errors (max 3 retries).
 */
import { GeminiError, GeminiUnavailable } from './gemini-errors.js'

type Env = Record<string, string | undefined>

const state = { calls: 0, last: 0 }

/** Reset the shared call counter (tests). */
export function resetGeminiState(): void {
  state.calls = 0
  state.last = 0
}

export interface CallGuardOptions {
  env?: Env
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/** Runs one request at a time under the cap, interval and retry rules. */
export function createCallGuard(options: CallGuardOptions = {}) {
  const env = options.env ?? process.env
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms))
  const now = options.now ?? Date.now
  const read = (name: string, fallback: number) => {
    const value = Number(env[name])
    return env[name] && Number.isFinite(value) ? value : fallback
  }
  const maxCalls = read('GEMINI_MAX_CALLS', 200)
  const intervalMs = read('GEMINI_MIN_INTERVAL_S', 4) * 1000

  const throttle = async () => {
    if (state.calls >= maxCalls)
      throw new GeminiUnavailable('Gemini call cap reached')
    const wait = state.last + intervalMs - now()
    if (state.last && wait > 0) await sleep(wait)
    state.calls++
    state.last = now()
  }

  return async function guarded<T>(request: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await throttle()
      try {
        return await request()
      } catch (error) {
        const status = (error as { status?: number }).status
        const retry = status === undefined || status === 429 || status >= 500
        if (!retry || attempt >= 3) {
          const label = status ? `HTTP ${status}` : (error as Error).name
          throw new GeminiError(`Gemini request failed: ${label}`, status)
        }
        await sleep(Math.min(2000 * 2 ** attempt, 30_000))
      }
    }
  }
}
