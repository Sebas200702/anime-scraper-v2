import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { MissingTarget } from '../src/libs/missingTasks/types.js'

const executed: string[] = []
const created: unknown[] = []
// `mock.module` dura toda la corrida: sin devolver los módulos reales, los
// archivos siguientes reciben estos dobles.
const realDb = { ...(await import('../src/libs/db.js')) }
const realTasks = { ...(await import('../src/repositories/tasks.js')) }
afterAll(() => {
  mock.module('../src/libs/db.js', () => realDb)
  mock.module('../src/repositories/tasks.js', () => realTasks)
})
mock.module('../src/libs/db.js', () => ({
  db: {
    execute: async (query: { queryChunks?: unknown[] }) => {
      executed.push(JSON.stringify(query.queryChunks ?? []))
      return { rows: [{ id: 1 }, { id: 2 }], rowCount: 2 }
    },
  },
}))
mock.module('../src/repositories/tasks.js', () => ({
  taskRepository: {
    createManyTasks: async (rows: unknown[]) => {
      created.push(...rows)
      return rows.length
    },
  },
}))
const { enqueueMissing } = await import('../src/repositories/missingTasks.js')

const target = (prepare: () => Promise<void>): MissingTarget => ({
  description: 't',
  source: 's',
  taskType: 't',
  priority: 1,
  fromSql: 'anime a',
  idSql: 'a.mal_id',
  entityId: (id) => `e${id}`,
  payload: (id) => ({ id }),
  prepare,
  countUnresolved: async () => 7,
})

describe('enqueueMissing prepare', () => {
  beforeEach(() => {
    executed.length = 0
    created.length = 0
  })

  test('dry writes nothing: no prepare, no tasks, only the candidate SELECT', async () => {
    let prepared = 0
    const result = await enqueueMissing(
      target(async () => {
        prepared++
      }),
      { dry: true }
    )
    expect(prepared).toBe(0)
    expect(created).toHaveLength(0)
    expect(executed).toHaveLength(1)
    expect(executed[0]).toContain('SELECT')
    expect(result).toEqual({
      matched: 2,
      created: 0,
      rearmed: 0,
      unresolved: 7,
    })
  })

  test('a real run prepares before reading the candidates', async () => {
    const order: string[] = []
    await enqueueMissing(
      target(async () => {
        order.push(`prepare@${executed.length}`)
      }),
      { dry: false }
    )
    expect(order).toEqual(['prepare@0'])
    expect(created).toHaveLength(2)
  })
})
