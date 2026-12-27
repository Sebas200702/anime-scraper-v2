import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { db } from '../../src/libs/db.js'
import { mediaRepository } from '../../src/repositories/media.js'

const inserted: unknown[] = []
const target = db as unknown as Record<string, unknown>
const original: Record<string, unknown> = {}

beforeEach(() => {
  inserted.length = 0
  for (const name of ['select', 'insert', 'execute'])
    original[name] = target[name]
  target.select = () => ({ from: () => ({ where: async () => [] }) })
  target.execute = async () => ({ rows: [] })
  target.insert = () => ({
    values: (values: unknown[]) => {
      inserted.push(...values)
      return {
        onConflictDoNothing: () => ({
          returning: async () => values.map((_, id) => ({ id })),
        }),
      }
    },
  })
})
afterEach(() => Object.assign(target, original))

const item = (mediaType: string) => ({
  entityType: 'artist' as const,
  entityId: 3,
  mediaType,
  src: `https://a.example/${mediaType}.avif`,
  size: null,
})

describe('saveMedia for artists', () => {
  test('writes the poster into artist_media', async () => {
    expect(
      await mediaRepository.saveMedia([item('poster')], 'animethemes')
    ).toBe(1)
    expect(inserted).toEqual([
      expect.objectContaining({ artistId: 3, priority: 40 }),
    ])
  })
  test("drops the old processor's picture type", async () => {
    expect(
      await mediaRepository.saveMedia([item('picture')], 'animethemes')
    ).toBe(0)
    expect(inserted).toEqual([])
  })
  test('drops provider placeholders', async () => {
    const src = 'https://cdn.myanimelist.net/images/questionmark_23.gif'
    expect(
      await mediaRepository.saveMedia([{ ...item('poster'), src }], 'mal')
    ).toBe(0)
  })
})
