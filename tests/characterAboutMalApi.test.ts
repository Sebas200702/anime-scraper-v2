import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { PgDialect } from 'drizzle-orm/pg-core'
import { getSourceConfig } from '../src/config/sources.js'
import { candidatesSql } from '../src/libs/missingTasks/sql.js'
import { getMissingTarget } from '../src/libs/missingTasks/targets.js'
import { processMalCharacterBios } from '../src/processors/malCharacterBios.js'
import { processMalCharacterPage } from '../src/processors/malCharacterPage.js'
import { fetchMalCharacterBios } from '../src/services/malCharacterBios.js'
import { fetchMalCharacterPage } from '../src/services/malCharacterPage.js'
import type { ScrapingTask } from '../src/types/index.js'

const page = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`./fixtures/character-about-mal-api/${name}`, import.meta.url),
      'utf8'
    )
  )
const task = { payload: { animeId: 1 } } as unknown as ScrapingTask

describe('fetchMalCharacterBios: paginación', () => {
  test('sigue paging.next y junta los nodos', async () => {
    const urls: string[] = []
    const pages = [page('page1.json'), page('page2.json')]
    const raw = await fetchMalCharacterBios(task, undefined, {
      clientId: 'x',
      get: async (url) => {
        urls.push(url)
        return pages[urls.length - 1]
      },
    })
    expect(urls[0]).toContain('/anime/1/characters?limit=500&fields=biography')
    expect(urls[1]).toContain('offset=3')
    expect(raw.nodes.map((n) => n.id)).toEqual([1, 2, 3, 4])
  })
})

describe('processMalCharacterBios: limpieza y fill-only', () => {
  test('HTML/BBCode/entidades a texto; vacíos y ausentes se descartan', async () => {
    const raw = {
      animeId: 1,
      nodes: [...page('page1.json').data, ...page('page2.json').data].map(
        (d: { node: { id: number; biography?: string } }) => ({
          id: d.node.id,
          biography: d.node.biography ?? null,
        })
      ),
    }
    const out = processMalCharacterBios(raw, task)
    expect(out).toEqual([
      {
        characterId: 1,
        about:
          "Birthdate: June 26, 2044\nHeight: 185 cm\n\nHe's a bounty hunter. See this page.",
      },
      { characterId: 4, about: 'Ex-cop.' },
    ])
  })
})

describe('preset character-about-mal-api', () => {
  test('una tarea por anime con ≥10.000 miembros y personajes sin about', () => {
    const t = getMissingTarget('character-about-mal-api')
    expect(t.source).toBe('malCharacterBios')
    expect(t.taskType).toBe('anime_character_bios_hydration')
    expect(t.entityId(5)).toBe('character_bios_5')
    expect(t.payload(5)).toEqual({ animeId: 5 })
    const { sql: text } = new PgDialect().sqlToQuery(
      candidatesSql(t, undefined)
    )
    expect(text).toContain('FROM anime a')
    expect(text).toContain('a.members >= 10000')
    expect(text).toContain('anime_character')
    expect(text).toContain("c.about IS NULL OR c.about = ''")
    expect(text).toContain('a.members DESC NULLS LAST')
  })
  test('fuente registrada', () => {
    expect(getSourceConfig('malCharacterBios').tasks).toHaveProperty(
      'anime_character_bios_hydration'
    )
  })
})

describe('malCharacterPage: salta el request si el about ya está', () => {
  const t = { payload: { characterId: 5 } } as unknown as ScrapingTask
  test('about lleno → sin HTTP; el processor devuelve null', async () => {
    const raw = await fetchMalCharacterPage(t, undefined, {
      hasAbout: async () => true,
    })
    expect(raw).toEqual({ characterId: 5, skipped: true })
    expect(processMalCharacterPage(raw, t)).toBeNull()
  })
})
