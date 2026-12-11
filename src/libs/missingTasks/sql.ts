import { type SQL, sql } from 'drizzle-orm'
import type { MissingTarget } from './types.js'

/** Ids de las filas del catálogo que cumplen el predicado, más relevantes primero. */
export const candidatesSql = (
  target: MissingTarget,
  limit: number | undefined
): SQL => {
  const where = target.whereSql
    ? sql` WHERE ${sql.raw(target.whereSql)}`
    : sql``
  const order = target.orderBySql
    ? sql` ORDER BY ${sql.raw(target.orderBySql)}`
    : sql` ORDER BY ${sql.raw(target.idSql)}`
  const cap = limit === undefined ? sql`` : sql` LIMIT ${limit}`
  return sql`SELECT ${sql.raw(target.idSql)} AS id FROM ${sql.raw(target.fromSql)}${where}${order}${cap}`
}

export interface ArmInput {
  source: string
  taskType: string
  priority: number
  /** `entity_id` en orden de relevancia (este trozo). */
  entityIds: string[]
  /** Total de ids de la corrida y posición del primero de este trozo. */
  total: number
  offset: number
}

/**
 * Re-arma las tareas indicadas (existentes o recién creadas): `pending`, sin
 * lease ni `skip_reason`, intentos a 0. **Nunca** toca `in_progress`: una
 * tarea con lease vigente la termina su worker. `scheduled_at` se escalona en
 * el pasado (1 ms por posición, la más relevante primero) para que el claim
 * (`ORDER BY priority DESC, scheduled_at`) siga el orden de relevancia.
 */
export const armTasksSql = (input: ArmInput): SQL => sql`
  UPDATE ingest.task t
  SET status = 'pending',
      priority = ${input.priority},
      attempts = 0,
      leased_until = NULL,
      skip_reason = NULL,
      last_error = NULL,
      scheduled_at = now() - ((${input.total}::int - 1 - (${input.offset}::int + e.ord - 1)) * interval '1 millisecond'),
      updated_at = now()
  FROM jsonb_array_elements_text(${JSON.stringify(input.entityIds)}::jsonb)
       WITH ORDINALITY AS e(entity_id, ord)
  WHERE t.source = ${input.source}
    AND t.task_type = ${input.taskType}
    AND t.entity_id = e.entity_id
    AND t.status <> 'in_progress'
`
