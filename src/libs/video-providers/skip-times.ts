/**
 * Validation of the per-file `intro` / `outro` segments a provider returns.
 * The values only describe the cut of the file they came with: never copy them
 * to another source.
 */
import type { SkipTime } from './types.js'

const MIN_SEGMENT_SECONDS = 20
const MAX_SEGMENT_SECONDS = 120

const parseSegment = (
  kind: SkipTime['kind'],
  value: unknown
): SkipTime | null => {
  if (typeof value !== 'object' || value === null) return null
  const { start, end } = value as { start?: unknown; end?: unknown }
  if (typeof start !== 'number' || typeof end !== 'number') return null
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0) return null
  const length = end - start
  if (length < MIN_SEGMENT_SECONDS || length > MAX_SEGMENT_SECONDS) return null
  return { kind, startSeconds: start, endSeconds: end }
}

/** Valid segments of one file, or undefined when nothing usable remains. */
export const parseSkipTimes = (
  intro: unknown,
  outro: unknown
): readonly SkipTime[] | undefined => {
  const segments = [
    parseSegment('Opening', intro),
    parseSegment('Ending', outro),
  ].filter((segment) => segment !== null)
  return segments.length > 0 ? segments : undefined
}
