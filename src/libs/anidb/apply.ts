import type { SQL } from 'drizzle-orm'
import {
  type EpisodeTitleFill,
  buildFillEpisodeTitlesSql,
} from '../../repositories/malEpisodeTitles.js'

export type SqlExecutor = (query: SQL) => Promise<{ rowCount?: number | null }>

/** Runs the fill-only UPDATE and returns the rows it really changed. */
export const applyEpisodeFills = async (
  execute: SqlExecutor,
  fills: EpisodeTitleFill[]
): Promise<number> => {
  if (fills.length === 0) return 0
  const result = await execute(buildFillEpisodeTitlesSql(fills))
  return result.rowCount ?? 0
}
