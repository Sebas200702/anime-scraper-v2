import { MiruroParseError } from './miruro-error.js'
import type { MiruroTitleInfo, MiruroTitleInsert } from './miruro-types.js'

/**
 * Mapea la identidad parseada del SSR a la fila de inserción de
 * `miruro_title` (staging de la fuente). Sin acceso a DB: el wiring lo hace
 * el consumidor de este módulo.
 *
 * `anilistId` es el join obligatorio (S2): ausente o no numérico →
 * MiruroParseError. `malId` es secundario: id inválido → null (el join no
 * depende de él). Un conteo null (sin pista de ese audio en Miruro) se
 * mapea a 0 para no bloquear el alta de títulos con un solo audio; 0
 * mantiene el invariante S3 (`n <= subCount` → ninguna URL de ese audio es
 * minteable).
 */
export const buildMiruroTitle = (
  parsed: MiruroTitleInfo,
  domain: string,
  now: Date = new Date(),
): MiruroTitleInsert => {
  const anilistRaw = parsed.externalIds.anilist?.[0]
  const anilistId = anilistRaw === undefined ? Number.NaN : Number(anilistRaw)
  if (!Number.isInteger(anilistId)) {
    throw new MiruroParseError(
      `anilist_id ausente o no numérico para el token ${parsed.token}`,
    )
  }
  const malRaw = parsed.externalIds.mal?.[0]
  const malId =
    malRaw !== undefined && Number.isInteger(Number(malRaw))
      ? Number(malRaw)
      : null
  return {
    token: parsed.token,
    slug: parsed.slug,
    anilistId,
    malId,
    subCount: parsed.episodeCounts.sub ?? 0,
    dubCount: parsed.episodeCounts.dub ?? 0,
    domain,
    fetchedAt: now,
  }
}
