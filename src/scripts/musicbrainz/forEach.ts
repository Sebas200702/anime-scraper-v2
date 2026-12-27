/** A list worked a few at a time, with a line of progress. */
import { log } from './options.js'

/** A failed call leaves its artist undecided; the next run asks again. */
export const forEach = async <T>(
  what: string,
  list: T[],
  workers: number,
  run: (item: T) => Promise<unknown>
) => {
  const queue = [...list]
  let done = 0
  let failed = 0
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        await run(item).catch((error) => {
          failed++
          log(`${what}: ${error instanceof Error ? error.message : error}`)
        })
        if (++done % 200 === 0 || done === list.length)
          log(`${what} ${done}/${list.length} failed=${failed}`)
      }
    })
  )
}
