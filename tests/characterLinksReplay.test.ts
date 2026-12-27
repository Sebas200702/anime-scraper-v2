/**
 * Replays the sync's matching over the casts of the dropped links, on local
 * data, without requests or writes. Each AniList character is offered back
 * with the stored name and nothing else that could tell it apart. Runs with
 * RUN_LOCAL_REPLAY=1 on the database the links were dropped from.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { db } from '../src/libs/db.js'
import {
  findCharactersByAnilistId,
  loadCasts,
} from '../src/repositories/anilistMedia/castSql.js'
import {
  matchCastCharacters,
  reconcileAnilistCharacter,
} from '../src/utils/anilistCast.js'

const DIR = '.cache/character-links'
const undo = existsSync(DIR)
  ? readdirSync(DIR)
      .filter((f) => f.startsWith('undo-'))
      .sort()
  : []
const RUN = Boolean(process.env.RUN_LOCAL_REPLAY) && undo.length > 0

interface Dropped {
  id: number
  name: string
  anilistId: number
}

describe.skipIf(!RUN)('a sync of the casts of the dropped links', () => {
  test('links none of them again', async () => {
    const dropped: Dropped[] = undo.flatMap((f) =>
      JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8'))
    )
    const byId = new Map(dropped.map((d) => [d.id, d]))
    const again = new Set<string>()
    let casts = 0
    for (const type of ['ANIME', 'MANGA'] as const) {
      const [table, column] =
        type === 'ANIME'
          ? ['anime_character', 'anime_id']
          : ['manga_character', 'manga_id']
      const { rows } = await db.execute(
        sql.raw(`SELECT DISTINCT ${column} AS id FROM ${table}
          WHERE character_id IN (${[...byId.keys()].join(',')})`)
      )
      const loaded = await loadCasts(
        type,
        rows.map((r) => Number(r.id))
      )
      for (const cast of loaded.values()) {
        casts++
        const back = cast.flatMap((m) => {
          const d = byId.get(m.characterId)
          return d ? [{ anilistId: d.anilistId, name: d.name }] : []
        })
        const matches = matchCastCharacters(back, cast)
        for (const c of back) {
          const hit = matches.get(c.anilistId)
          if (hit && byId.get(hit)?.anilistId === c.anilistId)
            again.add(`${hit}:${c.anilistId}`)
        }
      }
    }
    const found = await findCharactersByAnilistId(
      dropped.map((d) => d.anilistId)
    )
    for (const d of dropped)
      if (reconcileAnilistCharacter(d.anilistId, found).characterId === d.id)
        again.add(`${d.id}:${d.anilistId}`)
    expect(casts).toBeGreaterThan(0)
    expect([...again].sort()).toEqual([])
  }, 120_000)
})
