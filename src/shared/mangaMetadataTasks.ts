/**
 * Tareas del catálogo de metadatos de capítulos (`manga_metadata_hydration`).
 * Puro: el inicializador las crea con `taskRepository.createManyTasks`
 * (`ON CONFLICT DO NOTHING` sobre la identidad source/taskType/entityId).
 */
export const MANGA_METADATA_SOURCE = 'mangaMetadata'
export const MANGA_METADATA_TASK_TYPE = 'manga_metadata_hydration'

export const mangaMetadataEntityId = (mangaId: number) =>
  `manga_metadata_${mangaId}`

/**
 * Una tarea por manga que todavía no tiene la suya. `mangaIds` llega ordenado
 * por popularidad: la prioridad decrece por tramos de 1.000 para que el
 * barrido inicial empiece por los manga más leídos.
 */
export const mangaMetadataTaskRows = (
  mangaIds: number[],
  existingEntityIds: Set<string>
) =>
  mangaIds.flatMap((id, index) =>
    existingEntityIds.has(mangaMetadataEntityId(id))
      ? []
      : [
          {
            source: MANGA_METADATA_SOURCE,
            entityId: mangaMetadataEntityId(id),
            taskType: MANGA_METADATA_TASK_TYPE,
            priority: Math.max(1, 20 - Math.floor(index / 1000)),
            status: 'pending' as const,
            payload: { mangaId: id },
          },
        ]
  )
