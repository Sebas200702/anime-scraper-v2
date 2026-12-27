import { type SQL, sql } from 'drizzle-orm'
import { notIdentitySkip } from './identitySkip.js'

/**
 * Re-arma lo `skipped` (la dependencia pudo aparecer en la corrida anterior),
 * con 6 h de backoff: sin él, un `skipped` por dependencia inexistente se
 * re-armaba en cada tick (claim → skip → claim) y quemaba cuota.
 */
export const rearmSkippedSql = (source?: string): SQL => sql`
  UPDATE ingest.task AS t
  SET status = 'pending', scheduled_at = now(), updated_at = now()
  WHERE t.status = 'skipped'
    AND t.updated_at < now() - interval '6 hours'
    AND ${sql.raw(notIdentitySkip('t'))}
    ${source ? sql`AND t.source = ${source}` : sql``}
`
