import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { db } from '../src/libs/db.js'
import { taskRepository } from '../src/repositories/tasks.js'
import { rearmSkippedSql } from '../src/repositories/tasks/rearmSkippedSql.js'

const spies: { mockRestore: () => void }[] = []
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore()
})

const captureUpdates = () => {
  const sets: Record<string, unknown>[] = []
  spies.push(
    spyOn(db, 'update').mockImplementation((() => ({
      set: (values: Record<string, unknown>) => {
        sets.push(values)
        const done = Promise.resolve()
        return {
          where: () => Object.assign(done, { returning: async () => [] }),
        }
      },
    })) as never)
  )
  return sets
}

describe('queue state after a later attempt', () => {
  test('a completed task drops the error of an older attempt', async () => {
    const sets = captureUpdates()

    await taskRepository.completeTasks([1])
    await taskRepository.completeTasksWithRefresh([
      { id: 2, refreshSeconds: null },
    ])

    expect(sets.map((set) => set.lastError)).toEqual([null, null])
  })

  test('a skipped task drops it too', async () => {
    const sets = captureUpdates()

    await taskRepository.skipTasks([1], 'kitsu:no_episodes')

    expect(sets[0]?.lastError).toBeNull()
  })

  // Skips kept counting attempts (up to 52 with a maximum of 3), so the first
  // timeout or expired lease sent the task straight to dead_letter.
  test('a re-armed skipped task gets its attempts back', () => {
    const { sql } = new PgDialect().sqlToQuery(rearmSkippedSql('animeEpisodes'))

    expect(sql).toContain('attempts = 0')
  })
})
