/**
 * @module lyric-aligner/budget
 * Songs-per-day cap for the lyric worker, kept in a small JSON file so it
 * survives restarts and is shared by every worker process. A song costs about
 * two Gemini calls (align + translate), so the cap bounds the daily usage.
 * The counter resets by LOCAL date; `max <= 0` means unlimited.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface DailyBudget {
  readonly max: number
  /** Songs processed today. */
  used(): number
  remaining(): number
  reached(): boolean
  /** Count one song. */
  spend(): void
  /** Milliseconds until the counter resets (next local midnight). */
  msUntilReset(): number
}

export interface BudgetOptions {
  path: string
  max: number
  /** Injected clock (tests). */
  now?: () => Date
}

interface Counter {
  date: string
  count: number
}

/** `YYYY-MM-DD` in the machine's local time. */
export function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Open the budget; the file is created on the first `spend`. */
export function createDailyBudget(options: BudgetOptions): DailyBudget {
  const { path, max } = options
  const now = options.now ?? (() => new Date())
  const unlimited = max <= 0

  const read = (): Counter => {
    const today = localDate(now())
    try {
      const data = JSON.parse(readFileSync(path, 'utf8')) as Counter
      if (data.date === today && Number.isFinite(data.count))
        return { date: today, count: data.count }
    } catch {
      // missing or unreadable file: start the day from zero
    }
    return { date: today, count: 0 }
  }

  const budget: DailyBudget = {
    max,
    used: () => read().count,
    remaining: () => (unlimited ? Infinity : Math.max(0, max - read().count)),
    reached: () => !unlimited && read().count >= max,
    spend() {
      if (unlimited) return
      const counter = read()
      mkdirSync(dirname(path), { recursive: true })
      const temporary = `${path}.${process.pid}.tmp`
      writeFileSync(
        temporary,
        JSON.stringify({ date: counter.date, count: counter.count + 1 })
      )
      renameSync(temporary, path)
    },
    msUntilReset() {
      const clock = now()
      const next = new Date(
        clock.getFullYear(),
        clock.getMonth(),
        clock.getDate() + 1
      )
      return next.getTime() - clock.getTime()
    },
  }
  return budget
}
