/** What a URL proves about the owner of a row. */
import type { MediaRow } from './data.js'
import type { Provider, Verdict } from './types.js'
import { parseArtworkUrl } from './urls.js'

/**
 * TheTVDB reuses and renumbers records: the id in a URL names an owner only
 * while that record still lists one of the images stored under it.
 */
export const urlOwnerUnproven = (
  verdict: Verdict | string,
  provider: Provider,
  files: readonly string[],
  rows: readonly MediaRow[]
): boolean => {
  if (verdict !== 'foreign' || provider !== 'tvdb' || rows.length === 0)
    return false
  const listed = new Set(files)
  return !rows.some((row) => listed.has(parseArtworkUrl(row.src)?.path ?? ''))
}
