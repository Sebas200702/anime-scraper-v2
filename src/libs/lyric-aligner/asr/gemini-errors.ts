/**
 * @module lyric-aligner/asr/gemini-errors
 * Error types of the Gemini backend.
 */

/** No key or call cap spent: the selector skips this backend. */
export class GeminiUnavailable extends Error {}
/** Failed request; message is redacted and carries no headers. */
export class GeminiError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message)
  }
}

/**
 * Quota exhausted: HTTP 429/503 still failing after the guard's retries.
 * Callers must stop spending calls (the daily quota resets at midnight
 * Pacific time); `retryAfterMs` is the last server hint, when any.
 */
export class GeminiRateLimitError extends GeminiError {
  constructor(
    message: string,
    status?: number,
    readonly retryAfterMs?: number
  ) {
    super(message, status)
    this.name = 'GeminiRateLimitError'
  }
}
