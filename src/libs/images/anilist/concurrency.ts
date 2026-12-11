import { PoolExhaustedError } from './pool.js'

/**
 * Runs `fn` over `items` with `concurrency` workers. A dead pool aborts the
 * whole run (stop on ban); any other error is left to `fn` to handle.
 */
export const forEachConcurrent = async <T>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<void>
): Promise<{ aborted: boolean }> => {
  let next = 0
  let aborted = false
  const worker = async () => {
    while (!aborted) {
      const index = next++
      if (index >= items.length) return
      try {
        await fn(items[index]!, index)
      } catch (error) {
        if (error instanceof PoolExhaustedError) {
          aborted = true
          return
        }
        throw error
      }
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.max(1, Math.min(concurrency, items.length)) },
      worker
    )
  )
  return { aborted }
}

export const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size))
  return out
}
