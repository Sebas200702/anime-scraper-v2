import { CAST_ROLES, type CastRole, DEFAULT_CAST_ROLE } from './constants.js'

/**
 * Rol del reparto en el vocabulario canónico (`Main` / `Supporting` /
 * `Background`), sin importar mayúsculas (`MAIN`, `main`). Vacío o desconocido
 * cae en `Supporting`: la columna es NOT NULL y solo admite esos tres valores.
 */
export const normalizeCastRole = (
  role: string | null | undefined
): CastRole => {
  const key = (role ?? '').trim().toLowerCase()
  return CAST_ROLES.find((r) => r.toLowerCase() === key) ?? DEFAULT_CAST_ROLE
}
