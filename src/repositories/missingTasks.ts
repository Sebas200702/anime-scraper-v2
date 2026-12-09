import { db } from '../libs/db.js'
import { armTasksSql, candidatesSql } from '../libs/missingTasks/sql.js'
import type {
  MissingResult,
  MissingTarget,
} from '../libs/missingTasks/types.js'
import { taskRepository } from './tasks.js'

const CHUNK = 5000

/**
 * Encola la tarea de `target` para exactamente las filas del catálogo que
 * cumplen su predicado. Idempotente:
 *  1. `createManyTasks` crea las que faltan (`ON CONFLICT DO NOTHING`, mismo
 *     shape que los initializers),
 *  2. `armTasksSql` re-arma las existentes (`completed`/`failed`/`dead_letter`/
 *     `skipped`/`pending`) y nunca las `in_progress`.
 * Con `dry` solo cuenta: no escribe.
 */
export const enqueueMissing = async (
  target: MissingTarget,
  opts: { dry: boolean; limit?: number }
): Promise<MissingResult> => {
  // Con `dry` nada escribe: `prepare` (que puede escribir) no corre y solo se
  // cuentan las filas que ya son encolables.
  if (!opts.dry) await target.prepare?.()
  const unresolved = await target.countUnresolved?.()
  const found = await db.execute(candidatesSql(target, opts.limit))
  const ids = (found.rows as unknown as { id: number }[]).map((r) =>
    Number(r.id)
  )
  if (opts.dry || ids.length === 0) {
    return { matched: ids.length, created: 0, rearmed: 0, unresolved }
  }

  let created = 0
  let armed = 0
  for (let offset = 0; offset < ids.length; offset += CHUNK) {
    const slice = ids.slice(offset, offset + CHUNK)
    created += await taskRepository.createManyTasks(
      slice.map((id) => ({
        source: target.source,
        taskType: target.taskType,
        entityId: target.entityId(id),
        priority: target.priority,
        status: 'pending' as const,
        payload: target.payload(id),
      }))
    )
    const result = await db.execute(
      armTasksSql({
        source: target.source,
        taskType: target.taskType,
        priority: target.priority,
        entityIds: slice.map((id) => target.entityId(id)),
        total: ids.length,
        offset,
      })
    )
    armed += result.rowCount ?? 0
  }
  return {
    matched: ids.length,
    created,
    rearmed: Math.max(0, armed - created),
    unresolved,
  }
}
