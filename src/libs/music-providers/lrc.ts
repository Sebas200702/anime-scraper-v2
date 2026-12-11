const TIMESTAMP = /^\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/m

/** True when the text carries at least one `[mm:ss.xx]` line timestamp. */
export const isTimedLrc = (text: string): boolean => TIMESTAMP.test(text)

/** Splits a lyric blob into synced LRC or plain text. Empty -> neither. */
export const classifyLyric = (
  text: string | null | undefined
): { synced?: string; plain?: string } => {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  if (trimmed === '') return {}
  return isTimedLrc(trimmed) ? { synced: trimmed } : { plain: trimmed }
}
