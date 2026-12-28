import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { db } from '../src/libs/db.js'
import { animeEpisodesRepository } from '../src/repositories/animeEpisodes.js'

const spies: { mockRestore: () => void }[] = []
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore()
})

const episode = (animeId: number, number: number, title: string) => ({
  animeId,
  number,
  title,
})

describe('upsertAnimeEpisodesBatch', () => {
  // Postgres rejects the whole statement, and with it every task of the batch:
  // "ON CONFLICT DO UPDATE command cannot affect row a second time".
  test('sends each (anime, number) once', async () => {
    const sent: unknown[] = []
    const tx = {
      insert: () => ({
        values: (rows: unknown[]) => {
          sent.push(...rows)
          return { onConflictDoUpdate: async () => {} }
        },
      }),
    }
    spies.push(
      spyOn(db, 'transaction').mockImplementation((async (
        run: (t: unknown) => Promise<void>
      ) => run(tx)) as never)
    )

    const saved = await animeEpisodesRepository.upsertAnimeEpisodesBatch([
      episode(1, 1, 'first'),
      episode(1, 1, 'again'),
      episode(1, 2, 'two'),
      episode(2, 1, 'other anime'),
    ])

    expect(saved).toBe(3)
    expect(sent).toEqual([
      episode(1, 1, 'again'),
      episode(1, 2, 'two'),
      episode(2, 1, 'other anime'),
    ])
  })
})
