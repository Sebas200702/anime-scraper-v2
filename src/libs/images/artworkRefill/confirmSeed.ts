/** A seeded id is stored only when the identity gate accepts its title. */
import { sql } from 'drizzle-orm'
import type { ArtworkGate } from '../../artworkGate/types.js'
import type { Provider } from '../foreignArtwork/types.js'

export interface SeedHit {
  malId: number
  provider: Provider
  id: number
}

const key = ({ malId, provider, id }: SeedHit) => `${malId}:${provider}:${id}`

/** @param removed - `malId:provider:id` the cleanup took out */
export const confirmSeed = async (
  gate: ArtworkGate,
  removed: ReadonlySet<string>,
  hit: SeedHit
): Promise<boolean> =>
  !removed.has(key(hit)) &&
  (await gate.resolve(hit.malId, hit.provider, hit.id)).ok

export const readRemovedIds = async (): Promise<Set<string>> => {
  const { db } = await import('../../db.js')
  const table = 'ingest.external_id_foreign_removed_20261226'
  const probe = await db.execute(sql`SELECT to_regclass(${table}) AS name`)
  if (!(probe.rows[0] as { name: string | null }).name) return new Set()
  const rows = await db.execute(
    sql.raw(`SELECT anime_id AS "malId", provider, previous_id AS id
      FROM ${table}`)
  )
  return new Set((rows.rows as unknown as SeedHit[]).map(key))
}
