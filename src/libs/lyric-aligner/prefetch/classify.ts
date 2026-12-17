/**
 * @module lyric-aligner/prefetch/classify
 * Reads the answer of `GET /api/music/:id/lyrics` into a prefetch outcome.
 */

export type Outcome = 'synced' | 'plain' | 'none' | 'error'

export interface Classified {
  outcome: Outcome
  /** 429 or 5xx: the caller must back off. */
  throttled: boolean
}

/** Lyrics body of the API envelope `{ data: { lyrics } }`. */
interface Body {
  data?: { lyrics?: { synced?: boolean } | null }
}

/** Never throws; the body is read for its shape only (no text is kept). */
export async function classifyResponse(
  response: Response
): Promise<Classified> {
  const { status } = response
  if (status === 429 || status >= 500)
    return { outcome: 'error', throttled: true }
  if (status !== 200) return { outcome: 'error', throttled: false }
  let body: Body
  try {
    body = (await response.json()) as Body
  } catch {
    return { outcome: 'error', throttled: false }
  }
  const lyrics = body?.data?.lyrics
  if (lyrics === undefined) return { outcome: 'error', throttled: false }
  if (lyrics === null) return { outcome: 'none', throttled: false }
  return { outcome: lyrics.synced ? 'synced' : 'plain', throttled: false }
}
