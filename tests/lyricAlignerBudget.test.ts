import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createDailyBudget,
  localDate,
} from '../src/libs/lyric-aligner/budget.js'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import { watchQueue } from '../src/libs/lyric-aligner/watch.js'

const file = () => join(mkdtempSync(join(tmpdir(), 'budget-')), 'daily.json')

describe('daily budget', () => {
  test('counts songs and persists them across instances', () => {
    const path = file()
    const now = () => new Date(2026, 11, 13, 9, 0)
    const first = createDailyBudget({ path, max: 3, now })
    first.spend()
    first.spend()
    const second = createDailyBudget({ path, max: 3, now })
    expect(second.used()).toBe(2)
    expect(second.remaining()).toBe(1)
    second.spend()
    expect(createDailyBudget({ path, max: 3, now }).reached()).toBe(true)
  })

  test('resets on the next local date', () => {
    const path = file()
    let clock = new Date(2026, 11, 13, 23, 59)
    const budget = createDailyBudget({ path, max: 1, now: () => clock })
    budget.spend()
    expect(budget.reached()).toBe(true)
    clock = new Date(2026, 11, 14, 0, 1)
    expect(budget.reached()).toBe(false)
    expect(budget.used()).toBe(0)
  })

  test('msUntilReset reaches the next local midnight', () => {
    const now = () => new Date(2026, 11, 13, 23, 0)
    const budget = createDailyBudget({ path: file(), max: 1, now })
    expect(budget.msUntilReset()).toBe(3_600_000)
  })

  test('max 0 is unlimited and writes nothing', () => {
    const path = file()
    const budget = createDailyBudget({ path, max: 0 })
    budget.spend()
    expect(budget.reached()).toBe(false)
    expect(existsSync(path)).toBe(false)
  })

  test('an unreadable counter file restarts from zero', () => {
    const path = file()
    writeFileSync(path, '{broken')
    const budget = createDailyBudget({ path, max: 2 })
    expect(budget.used()).toBe(0)
    budget.spend()
    expect(JSON.parse(readFileSync(path, 'utf8')).count).toBe(1)
  })

  test('localDate is zero padded', () => {
    expect(localDate(new Date(2026, 0, 5, 12))).toBe('2026-01-05')
  })
})

describe('watchQueue with a budget', () => {
  const config = loadConfig({ LYRICS_DATABASE_URL: 'postgres://x' })

  test('pauses at the limit, then stops on abort', async () => {
    const budget = createDailyBudget({ path: file(), max: 2 })
    const controller = new AbortController()
    const logs: string[] = []
    let runs = 0
    await watchQueue(
      {} as never,
      { config, log: (m: string) => logs.push(m) } as never,
      controller.signal,
      {
        budget,
        runOnce: async () => {
          runs++
          budget.spend()
          return true
        },
        sleep: async () => controller.abort(),
      }
    )
    expect(runs).toBe(2)
    expect(logs.some((m) => m.includes('daily budget reached'))).toBe(true)
  })

  test('an already aborted signal runs nothing', async () => {
    const controller = new AbortController()
    controller.abort()
    let runs = 0
    await watchQueue({} as never, { config } as never, controller.signal, {
      runOnce: async () => {
        runs++
        return true
      },
    })
    expect(runs).toBe(0)
  })
})
