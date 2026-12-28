import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { db } from '../src/libs/db.js'
import { processAnimeEpisodes } from '../src/processors/animeEpisodes.js'
import { animeEpisodesRepository } from '../src/repositories/animeEpisodes.js'
import type { ScrapingTask } from '../src/types/index.js'

const spies: { mockRestore: () => void }[] = []
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore()
})

const episode = (animeId: number, number: number, title: string) => ({
  animeId,
  number,
  title,
})

const captureWrites = () => {
  const rows: unknown[] = []
  const sets: Record<string, never>[] = []
  const tx = {
    insert: () => ({
      values: (batch: unknown[]) => {
        rows.push(...batch)
        return {
          onConflictDoUpdate: async (o: { set: Record<string, never> }) => {
            sets.push(o.set)
          },
        }
      },
    }),
  }
  spies.push(
    spyOn(db, 'transaction').mockImplementation((async (
      run: (t: unknown) => Promise<void>
    ) => run(tx)) as never)
  )
  return { rows, sets }
}

describe('upsertAnimeEpisodesBatch', () => {
  // Postgres rejects the whole statement, and with it every task of the batch:
  // "ON CONFLICT DO UPDATE command cannot affect row a second time".
  test('sends each (anime, number) once', async () => {
    const { rows } = captureWrites()

    const saved = await animeEpisodesRepository.upsertAnimeEpisodesBatch([
      episode(1, 1, 'first'),
      episode(1, 1, 'again'),
      episode(1, 2, 'two'),
      episode(2, 1, 'other anime'),
    ])

    expect(saved).toBe(3)
    expect(rows).toEqual([
      episode(1, 1, 'again'),
      episode(1, 2, 'two'),
      episode(2, 1, 'other anime'),
    ])
  })

  test('an empty duplicate does not blank the full one', async () => {
    const { rows } = captureWrites()

    await animeEpisodesRepository.upsertAnimeEpisodesBatch([
      { ...episode(1, 1, 'Title'), synopsis: 'Story', aired: null },
      { ...episode(1, 1, ''), synopsis: '', aired: '2004-01-06' },
    ])

    expect(rows).toEqual([
      { ...episode(1, 1, 'Title'), synopsis: 'Story', aired: '2004-01-06' },
    ])
  })

  test('an empty string never overwrites a stored value', async () => {
    const { sets } = captureWrites()

    await animeEpisodesRepository.upsertAnimeEpisodesBatch([episode(1, 1, '')])

    const dialect = new PgDialect()
    for (const column of ['title', 'synopsis', 'duration', 'aired']) {
      expect(dialect.sqlToQuery(sets[0]![column]!).sql).toBe(
        `coalesce(nullif(excluded."${column}", ''), "episode"."${column}")`
      )
    }
  })
})

describe('processAnimeEpisodes', () => {
  test('an unknown length leaves the duration empty', () => {
    const task = { payload: { anime_id: 1 } } as unknown as ScrapingTask
    const attributes = { number: 1, titles: {}, length: null }

    const result = processAnimeEpisodes(
      { data: [{ attributes }] } as never,
      task
    )

    expect(result.episodes[0]?.duration).toBe('')
  })
})
