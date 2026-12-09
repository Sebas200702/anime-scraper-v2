/**
 * Preset de un "missing field" initializer: qué filas del catálogo faltan
 * (predicado SQL) y qué tarea de `ingest.task` las rellena.
 *
 * Los fragmentos SQL son constantes del repo (nunca entrada de usuario): se
 * inyectan con `sql.raw`. Los alias del catálogo son los de `fromSql`.
 */
export interface MissingTarget {
  description: string
  source: string
  taskType: string
  priority: number
  /** `FROM` del catálogo, con alias (p. ej. `anime a`). */
  fromSql: string
  /** Columna entera que identifica la entidad (p. ej. `a.mal_id`). */
  idSql: string
  /** Predicado de "falta algo"; `undefined` = todas las filas. */
  whereSql?: string
  /** Expresión de orden (más relevante primero), p. ej. `a.members DESC NULLS LAST`. */
  orderBySql?: string
  entityId: (id: number) => string
  payload: (id: number) => Record<string, unknown>
  /**
   * Paso previo (puede escribir): p. ej. resolver identidades que `entityId`
   * necesita. Solo corre fuera de `--dry`.
   */
  prepare?: () => Promise<void>
  /** Filas que cumplirían el predicado pero aún no se pueden encolar. */
  countUnresolved?: () => Promise<number>
}

export interface MissingArgs {
  target: string
  dry: boolean
  limit: number | undefined
}

export interface MissingResult {
  matched: number
  created: number
  rearmed: number
  /** Filas del predicado sin identidad resoluble (solo si el preset la define). */
  unresolved?: number
}
