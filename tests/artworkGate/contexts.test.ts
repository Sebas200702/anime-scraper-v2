import { describe, expect, test } from 'bun:test'
import { buildContexts } from '../../src/libs/artworkGate/contexts.js'
import { anime } from './fixtures.js'

describe('buildContexts', () => {
  test('gathers the related titles of a batch with one query per level', async () => {
    const edges = [
      { a: 1, b: 2 },
      { a: 2, b: 3 },
      { a: 10, b: 11 },
    ]
    const queried: number[][] = []
    const contexts = await buildContexts([3, 10], {
      relations: async (ids) => {
        queried.push(ids)
        return edges.filter((e) => ids.includes(e.a) || ids.includes(e.b))
      },
      anime: async (ids) => ids.map((id) => anime(id, `title ${id}`)),
    })
    expect(contexts.get(3)?.related.map((a) => a.malId)).toEqual([2, 1])
    expect(contexts.get(10)?.related.map((a) => a.malId)).toEqual([11])
    expect(queried.length).toBeLessThanOrEqual(4)
  })
})
