import { and, eq, inArray, sql } from 'drizzle-orm'
import { MEDIA_SOURCE_PRIORITY } from '../config/sources.js'
import { db } from '../libs/db.js'
import {
  animeMedia,
  artistMedia,
  characterMedia,
  episodeMedia,
  musicMedia,
  producerMedia,
  staffMedia,
} from '../schemas/media.js'
import { isProviderPlaceholderUrl } from '../shared/imagePlaceholders.js'
import type { NewMedia } from '../types/index.js'

/**
 * El catálogo de anidev normaliza la media **por entidad** (`anime_media`,
 * `character_media`, …) en vez de una tabla `media` polimórfica, y esas tablas
 * no tienen índice único sobre su clave natural. Así que aquí se enruta cada
 * ítem a su tabla y se descarta lo ya presente, para que re-ejecutar el
 * backfill no duplique filas.
 */

type MediaTable = typeof animeMedia

const chunkRows = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size))
  return out
}

const mediaWarned = new Set<string>()

const MEDIA_TABLES: Record<string, unknown> = {
  anime: animeMedia,
  character: characterMedia,
  staff: staffMedia,
  producer: producerMedia,
  episode: episodeMedia,
  music: musicMedia,
  artist: artistMedia,
}

// Las tablas comparten columnas comunes pero no su FK, así que se usa una y se
// castea en el punto de uso (el FK lo resuelve `columnFor`).
const tableFor = (entityType: string): MediaTable | null =>
  (MEDIA_TABLES[entityType] as MediaTable | undefined) ?? null

const fkColumnFor = (
  entityType: string
):
  | 'animeId'
  | 'characterId'
  | 'staffId'
  | 'producerId'
  | 'episodeId'
  | 'musicId'
  | 'artistId' => {
  switch (entityType) {
    case 'artist':
      return 'artistId'
    case 'character':
      return 'characterId'
    case 'staff':
      return 'staffId'
    case 'producer':
      return 'producerId'
    case 'episode':
      return 'episodeId'
    case 'music':
      return 'musicId'
    default:
      return 'animeId'
  }
}

const columnFor = (entityType: string) => {
  switch (entityType) {
    case 'artist':
      return artistMedia.artistId
    case 'character':
      return characterMedia.characterId
    case 'staff':
      return staffMedia.staffId
    case 'producer':
      return producerMedia.producerId
    case 'episode':
      return episodeMedia.episodeId
    case 'music':
      return musicMedia.musicId
    default:
      return animeMedia.animeId
  }
}

type ReconcileItem = {
  entityId: number
  mediaType: string
  src: string
  source: string
  priority: number
  language: string | null
}

const reconcilePlain = (
  table: MediaTable,
  column: ReturnType<typeof columnFor>,
  items: ReconcileItem[]
) => sql`
  UPDATE ${table}
  SET source = v.source, priority = v.priority
  FROM (VALUES ${sql.join(
    items.map(
      (item) =>
        sql`(${item.entityId}::int, ${item.mediaType}::text, ${item.src}::text, ${item.source}::text, ${item.priority}::int)`
    ),
    sql`, `
  )}) AS v(entity_id, media_type, src, source, priority)
  WHERE ${column} = v.entity_id
    AND ${table.mediaType} = v.media_type
    AND ${table.src} = v.src
    AND (${table.source} IS DISTINCT FROM v.source
         OR ${table.priority} IS DISTINCT FROM v.priority)
`

/** Variante de `anime_media`: además reconcilia `language`. */
const reconcileWithLanguage = (
  table: MediaTable,
  column: ReturnType<typeof columnFor>,
  items: ReconcileItem[]
) => sql`
  UPDATE ${table}
  SET source = v.source, priority = v.priority,
      language = COALESCE(v.language, ${table.language})
  FROM (VALUES ${sql.join(
    items.map(
      (item) =>
        sql`(${item.entityId}::int, ${item.mediaType}::text, ${item.src}::text, ${item.source}::text, ${item.priority}::int, ${item.language}::text)`
    ),
    sql`, `
  )}) AS v(entity_id, media_type, src, source, priority, language)
  WHERE ${column} = v.entity_id
    AND ${table.mediaType} = v.media_type
    AND ${table.src} = v.src
    AND (${table.source} IS DISTINCT FROM v.source
         OR ${table.priority} IS DISTINCT FROM v.priority
         OR ${table.language} IS DISTINCT FROM COALESCE(v.language, ${table.language}))
`

const keyOf = (entityId: number, mediaType: string, src: string) =>
  `${entityId}|${mediaType}|${src}`

export const mediaRepository = {
  /**
   * Guarda media de **una fuente** (`source`): rellena su `priority` desde
   * `MEDIA_SOURCE_PRIORITY` para que el catálogo pueda ordenar variantes
   * (AniList primero para banners) y descarta lo que ya está.
   */
  async saveMedia(allItems: NewMedia[], source: string): Promise<number> {
    // Nunca se guarda el placeholder de un proveedor (S1 de image-coverage).
    // `/media` solo sirve `poster` para artistas: el `picture` del procesador
    // antiguo de AnimeThemes no se guarda.
    const items = allItems.filter(
      (i) =>
        !isProviderPlaceholderUrl(i.src) &&
        (i.entityType !== 'artist' || i.mediaType === 'poster')
    )
    if (items.length === 0) return 0

    const priority = MEDIA_SOURCE_PRIORITY[source] ?? 100

    // Un tipo sin tabla en el DDL de anidev: se avisa una vez y se
    // descarta (mejor explícito que perderlo en silencio).
    const unsupported = items.filter((item) => !tableFor(item.entityType))
    if (unsupported.length > 0) {
      const types = [...new Set(unsupported.map((i) => i.entityType))].join(
        ', '
      )
      if (!mediaWarned.has(types)) {
        mediaWarned.add(types)
        console.warn(
          `📡 Media sin tabla en el DDL de anidev (${types}): ${unsupported.length} ítem(s) descartado(s)`
        )
      }
    }

    let saved = 0

    for (const entityType of [
      'anime',
      'character',
      'staff',
      'producer',
      'episode',
      'music',
      'artist',
    ] as const) {
      const table = tableFor(entityType)
      if (!table) continue

      const rows = items.filter((item) => item.entityType === entityType)
      if (rows.length === 0) continue

      const fk = fkColumnFor(entityType)
      const column = columnFor(entityType)
      const ids = [...new Set(rows.map((row) => row.entityId))]

      // Sin índice único en el DDL: se filtra lo que ya está antes de insertar
      // (idempotencia del backfill sin inventar constraints que no son nuestros).
      const existing = await db
        .select({
          entityId: column,
          mediaType: table.mediaType,
          src: table.src,
        })
        .from(table)
        .where(inArray(column, ids))

      const present = new Set(
        existing.map((row) =>
          keyOf(row.entityId as number, row.mediaType, row.src)
        )
      )

      // Solo `anime_media` tiene la columna `language` (ISO 639-2 de TVDB).
      const hasLanguage = entityType === 'anime'

      const pending = rows
        .filter(
          (row) => !present.has(keyOf(row.entityId, row.mediaType, row.src))
        )
        .map((row) => ({
          [fk]: row.entityId,
          mediaType: row.mediaType,
          src: row.src,
          size: row.size ?? null,
          source: row.source ?? source,
          priority: row.priority ?? priority,
          ...(hasLanguage ? { language: row.language ?? null } : {}),
        })) as (typeof table.$inferInsert)[]

      // Reconciliación: una fila ya presente pero con otro `source`/`priority`
      // (p. ej. escrita antes de que existieran esas columnas) se actualiza, así
      // el orden de preferencia converge sin duplicar media.
      const reconcile = rows
        .filter((row) =>
          present.has(keyOf(row.entityId, row.mediaType, row.src))
        )
        .map((row) => ({
          entityId: row.entityId,
          mediaType: row.mediaType,
          src: row.src,
          source: row.source ?? source,
          priority: row.priority ?? priority,
          language: row.language ?? null,
        }))

      for (const chunkItems of chunkRows(reconcile, 200)) {
        await db.execute(
          hasLanguage
            ? reconcileWithLanguage(table, column, chunkItems)
            : reconcilePlain(table, column, chunkItems)
        )
      }

      if (pending.length === 0) continue
      const chunkSize = 500
      for (let i = 0; i < pending.length; i += chunkSize) {
        const inserted = await db
          .insert(table)
          .values(pending.slice(i, i + chunkSize))
          .onConflictDoNothing()
          .returning({ id: table.id })
        saved += inserted.length
      }
    }

    return saved
  },

  /** Limpia una media concreta (uso puntual desde los repositorios). */
  async deleteMedia(entityType: string, entityId: number, src: string) {
    const table = tableFor(entityType)
    if (!table) return
    await db
      .delete(table)
      .where(and(eq(columnFor(entityType), entityId), eq(table.src, src)))
  },
}
