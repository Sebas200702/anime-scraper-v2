import { describe, expect, test } from 'bun:test'
import { parseRefreshArgs } from '../../src/libs/enrich-refresh/args.js'
import { exitCode, runRefresh } from '../../src/libs/enrich-refresh/runner.js'
import type { State, Step } from '../../src/libs/enrich-refresh/types.js'

const memoryState = () => {
  const marked: Record<string, number[]> = {}
  const state: State = {
    due: async (step, ids) =>
      ids.filter((id) => !marked[step.name]?.includes(id)),
    mark: async (step, ids) => {
      marked[step.name] = [...(marked[step.name] ?? []), ...ids]
    },
  }
  return { state, marked }
}

const log: string[] = []
const step = (name: string, ids: number[], over: Partial<Step> = {}): Step => ({
  name,
  intervalDays: 1,
  batch: 2,
  candidates: async () => ids,
  run: async (part) => {
    log.push(`${name}:${part.join(',')}`)
    return { filled: part.length }
  },
  ...over,
})

describe('enrich refresh runner', () => {
  test('steps run in order, in batches, and report their counts', async () => {
    log.length = 0
    const { state } = memoryState()
    const report = await runRefresh([step('a', [1, 2, 3]), step('b', [4])], {
      state,
    })
    expect(log).toEqual(['a:1,2', 'a:3', 'b:4'])
    expect(report[0]).toEqual({
      step: 'a',
      tried: 3,
      filled: 3,
      skipped: 0,
      failed: 0,
      left: 0,
    })
    expect(exitCode(report)).toBe(0)
  })

  test('a failing step does not stop the rest and is not marked', async () => {
    log.length = 0
    const { state, marked } = memoryState()
    const broken = step('a', [1, 2, 3], {
      run: async () => {
        throw new Error('boom')
      },
    })
    const report = await runRefresh([broken, step('b', [4])], { state })
    expect(report[0]).toMatchObject({ tried: 0, failed: 3, left: 0 })
    expect(report[0]?.error).toBe('boom')
    expect(marked).toEqual({ b: [4] })
    expect(exitCode(report)).toBe(1)
  })

  test('a batch that always fails does not block the later ones', async () => {
    const { state, marked } = memoryState()
    const stuck = step('a', [1, 2, 3], {
      run: async (part) => {
        if (part.includes(1)) throw new Error('boom')
        return { filled: 1 }
      },
    })
    const report = await runRefresh([stuck], { state })
    expect(report[0]).toMatchObject({ tried: 1, failed: 2, error: 'boom' })
    expect(marked.a).toEqual([3])
  })

  test('failed ids are tried again, the others are not', async () => {
    const { state, marked } = memoryState()
    const partial = step('a', [1, 2], {
      run: async () => ({ filled: 0, failed: [2] }),
    })
    const report = await runRefresh([partial], { state })
    expect(report[0]).toMatchObject({ tried: 1, failed: 1 })
    expect(marked.a).toEqual([1])
  })

  test('ids a step wants to see again are left, not failed', async () => {
    const { state, marked } = memoryState()
    const unsure = step('a', [1, 2], {
      run: async () => ({ filled: 0, again: [1] }),
    })
    const report = await runRefresh([unsure], { state })
    expect(report[0]).toMatchObject({ tried: 1, failed: 0, left: 1 })
    expect(marked.a).toEqual([2])
    expect(exitCode(report)).toBe(0)
  })

  test('the deadline ends the run and the next one resumes', async () => {
    log.length = 0
    const { state } = memoryState()
    let clock = 0
    const slow = step('a', [1, 2, 3, 4], {
      run: async (part) => {
        clock += 10
        log.push(part.join(','))
        return { filled: 0 }
      },
    })
    const first = await runRefresh([slow, step('b', [9])], {
      state,
      deadline: 5,
      now: () => clock,
    })
    expect(first.map((r) => r.left)).toEqual([2, 1])
    const second = await runRefresh([slow], { state })
    expect(second[0]).toMatchObject({ tried: 2, skipped: 2, left: 0 })
    expect(log).toEqual(['1,2', '3,4'])
  })

  test('a dry run calls no step and marks nothing', async () => {
    log.length = 0
    const { state, marked } = memoryState()
    const report = await runRefresh([step('a', [1])], { state, dry: true })
    expect(report[0]).toMatchObject({ tried: 0, left: 1 })
    expect(log).toEqual([])
    expect(marked).toEqual({})
  })

  test('arguments', () => {
    expect(parseRefreshArgs([])).toMatchObject({
      dry: false,
      allowRemote: false,
      deadlineSeconds: 14_400,
    })
    expect(
      parseRefreshArgs(['--limit', '5', '--only', 'about,music'])
    ).toMatchObject({ limit: 5, only: ['about', 'music'] })
    expect(() => parseRefreshArgs(['--fresh'])).toThrow('Unknown argument')
  })

  test('gives a step the deadline and marks its soon ids for sooner', async () => {
    const marks: [number[], number | undefined][] = []
    const seen: (number | undefined)[] = []
    const state: State = {
      due: async (_, ids) => ids,
      mark: async (_, ids, dueInDays) => void marks.push([ids, dueInDays]),
    }
    const report = await runRefresh(
      [
        step('a', [1, 2], {
          soonDays: 3,
          run: async (_, deadline) => {
            seen.push(deadline)
            return { filled: 0, soon: [2] }
          },
        }),
      ],
      { state, deadline: 9e15 }
    )
    expect(seen).toEqual([9e15])
    expect(marks).toEqual([
      [[1], undefined],
      [[2], 3],
    ])
    expect(report[0]).toMatchObject({ tried: 2, left: 0 })
  })
})
