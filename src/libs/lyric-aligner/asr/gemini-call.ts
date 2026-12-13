/**
 * @module lyric-aligner/asr/gemini-call
 * Quota guard shared by EVERY Gemini request of the process (transcription
 * and translation): per-process call cap (`GEMINI_MAX_CALLS`), minimum
 * spacing (`GEMINI_MIN_INTERVAL_S`, default 8) and one cooldown clock: when
 * any call gets 429/503, all callers wait. Rate limits retry after the
 * server's `Retry-After` or 30 s, 60 s, 120 s (max 3 retries) and then fail
 * with `GeminiRateLimitError`; network and other 5xx errors retry briefly.
 */
import {
  GeminiError,
  GeminiRateLimitError,
  GeminiUnavailable,
} from './gemini-errors.js'
import { MAX_RETRIES, backoffMs, retryAfterMs } from './gemini-retry.js'

type Env = Record<string, string | undefined>

/**
 * Default `GEMINI_MAX_CALLS`: far above the plan of any cut (60-line chunks,
 * each asked up to twice, times two with a fallback model: 200 calls cover
 * songs of ~1500 lines) yet still a hard stop for runaway loops.
 */
export const DEFAULT_MAX_CALLS = 200

const state = { calls: 0, last: 0, cooldownUntil: 0, lastError: '' }

/** Reset the shared call counter, spacing and cooldown (tests). */
export function resetGeminiState(): void {
  state.calls = 0
  state.last = 0
  state.cooldownUntil = 0
  state.lastError = ''
}

/** Cap and requests actually issued so far by this process. */
export function geminiCallUsage(env: Env = process.env) {
  const cap = Number(env.GEMINI_MAX_CALLS)
  const valid = env.GEMINI_MAX_CALLS && Number.isFinite(cap)
  return { cap: valid ? cap : DEFAULT_MAX_CALLS, used: state.calls }
}

export interface CallGuardOptions {
  env?: Env
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/** Per-request overrides of the guard. */
export interface GuardCall {
  /** Retries after the first attempt (default 3). */
  retries?: number
  /** Skip the shared cooldown (a different model has its own quota). */
  ignoreCooldown?: boolean
}

/** Runs one request at a time under the cap, spacing and retry rules. */
export function createCallGuard(options: CallGuardOptions = {}) {
  const env = options.env ?? process.env
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms))
  const now = options.now ?? Date.now
  const read = (name: string, fallback: number) => {
    const value = Number(env[name])
    return env[name] && Number.isFinite(value) ? value : fallback
  }
  const maxCalls = geminiCallUsage(env).cap
  const intervalMs = read('GEMINI_MIN_INTERVAL_S', 8) * 1000

  const throttle = async (ignoreCooldown: boolean) => {
    if (state.calls >= maxCalls) {
      const last = state.lastError ? `; last error: ${state.lastError}` : ''
      throw new GeminiUnavailable(
        `Gemini call cap reached (cap ${maxCalls}, ${state.calls} calls issued${last})`
      )
    }
    const cooldown = ignoreCooldown ? 0 : state.cooldownUntil
    // the slot is reserved before sleeping so concurrent callers queue up
    const slot = Math.max(now(), state.last + intervalMs, cooldown)
    state.calls++
    state.last = slot
    if (slot > now()) await sleep(slot - now())
    // a 429 seen by another caller while this one slept moves the cooldown
    if (!ignoreCooldown && state.cooldownUntil > cooldown)
      await sleep(state.cooldownUntil - Math.max(now(), cooldown))
  }

  return async function guarded<T>(
    request: () => Promise<T>,
    call: GuardCall = {}
  ): Promise<T> {
    const retries = call.retries ?? MAX_RETRIES
    for (let attempt = 0; ; attempt++) {
      await throttle(call.ignoreCooldown ?? false)
      try {
        return await request()
      } catch (error) {
        const status = (error as { status?: number }).status
        const label = status ? `HTTP ${status}` : (error as Error).name
        state.lastError = label
        if (status === 429 || status === 503) {
          const hint = retryAfterMs(error, now)
          const wait = backoffMs(attempt, hint)
          state.cooldownUntil = Math.max(state.cooldownUntil, now() + wait)
          if (attempt >= retries)
            throw new GeminiRateLimitError(
              `Gemini rate limited: ${label}`,
              status,
              hint
            )
          continue
        }
        const transient = status === undefined || status >= 500
        if (!transient || attempt >= retries)
          throw new GeminiError(`Gemini request failed: ${label}`, status)
        await sleep(Math.min(2000 * 2 ** attempt, 30_000))
      }
    }
  }
}
