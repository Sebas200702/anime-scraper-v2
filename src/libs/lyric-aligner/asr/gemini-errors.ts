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
