/**
 * @module lyric-aligner/asr/gemini-key
 * Gemini API key lookup and redaction. The key is read only from
 * `GEMINI_API_KEY` or the file `GEMINI_API_KEY_FILE` (default
 * `~/.config/anidev/gemini-api-key`), trimmed, and never logged.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

type Env = Record<string, string | undefined>

/** Key string, or `''` when none is configured. */
export function readGeminiKey(env: Env = process.env): string {
  const direct = (env.GEMINI_API_KEY ?? '').trim()
  if (direct) return direct
  const file =
    env.GEMINI_API_KEY_FILE || join(homedir(), '.config/anidev/gemini-api-key')
  try {
    return readFileSync(file, 'utf8').trim()
  } catch {
    return ''
  }
}

/** Remove the key and any Google-API-key-shaped token from a message. */
export function redact(text: string, key: string): string {
  const cleaned = key ? text.split(key).join('***') : text
  return cleaned.replace(/AIza[\w-]{20,}/g, '***')
}
