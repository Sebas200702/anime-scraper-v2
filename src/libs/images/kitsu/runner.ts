import {
  BATCH_SIZE,
  type Ctx,
  processAnimeBatch,
  processAnimeCharacters,
  processMangaBatch,
  processPeopleBatch,
} from './processors.js'
import { animeTargets, mangaTargets, staffTargets } from './targets.js'
import type { KitsuEntity } from './types.js'

export interface RunOptions {
  limit?: number
  concurrency: number
  maxCharacterPages?: number
  onProgress?: (entity: KitsuEntity, done: number, total: number) => void
}

export const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size))
  return out
}

/** Ejecuta `fn` sobre cada ítem con a lo más `concurrency` en vuelo. */
export const mapPool = async <T>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<void>
) => {
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      try {
        await fn(items[index] as T, index)
      } catch (error) {
        console.warn(
          `kitsu: unidad ${index} falló: ${(error as Error).message}`
        )
      }
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.max(1, Math.min(concurrency, items.length)) },
      worker
    )
  )
}

const track = (options: RunOptions, entity: KitsuEntity, total: number) => {
  let done = 0
  return () => options.onProgress?.(entity, ++done, total)
}

export const runEntity = async (
  entity: KitsuEntity,
  ctx: Ctx,
  options: RunOptions
) => {
  if (entity === 'anime') {
    const batches = chunk(await animeTargets(options.limit), BATCH_SIZE)
    const tick = track(options, entity, batches.length)
    await mapPool(batches, options.concurrency, async (batch) => {
      await processAnimeBatch(batch, ctx)
      tick()
    })
  } else if (entity === 'manga') {
    const targets = (await mangaTargets(options.limit)).map((r) => r.mal_id)
    const batches = chunk(targets, BATCH_SIZE)
    const tick = track(options, entity, batches.length)
    await mapPool(batches, options.concurrency, async (batch) => {
      await processMangaBatch(batch, ctx)
      tick()
    })
    console.log(`[manga] ambiguousMapping=${ctx.stats.ambiguousMapping}`)
  } else if (entity === 'people') {
    const targets = (await staffTargets(options.limit)).map((r) => r.mal_id)
    const batches = chunk(targets, BATCH_SIZE)
    const tick = track(options, entity, batches.length)
    await mapPool(batches, options.concurrency, async (batch) => {
      await processPeopleBatch(batch, ctx)
      tick()
    })
  } else {
    const targets = await animeTargets(options.limit)
    const tick = track(options, entity, targets.length)
    await mapPool(targets, options.concurrency, async (target) => {
      await processAnimeCharacters(
        target.kitsu_id,
        ctx,
        options.maxCharacterPages
      )
      tick()
    })
  }
}
