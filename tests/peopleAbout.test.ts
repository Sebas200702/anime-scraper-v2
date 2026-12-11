import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SOURCE_HOSTS, getSourceConfig } from '../src/config/sources.js'
import { candidatesSql } from '../src/libs/missingTasks/sql.js'
import { getMissingTarget } from '../src/libs/missingTasks/targets.js'
import { processMalCharacterPage } from '../src/processors/malCharacterPage.js'
import { processMalPeople } from '../src/processors/malPeople.js'
import type { ScrapingTask } from '../src/types/index.js'

const fixture = (name: string) =>
  readFileSync(
    new URL(`./fixtures/people-about/${name}`, import.meta.url),
    'utf8'
  )
const task = {} as unknown as ScrapingTask
const dialect = new PgDialect()

describe('processMalPeople: about del staff (S4)', () => {
  test('saca el texto de "More" y sigue sacando el retrato', () => {
    const result = processMalPeople(
      { html: fixture('staff.html'), staffId: 7 },
      task
    )
    expect(result.staffMedia).toEqual([
      {
        entityId: 7,
        src: 'https://cdn.myanimelist.net/images/voiceactors/1/99999.jpg',
        mediaType: 'poster',
      },
    ])
    expect(result.staffAbout).toEqual([
      {
        staffId: 7,
        about:
          'Hometown: Tokyo, Japan\nBlood type: AB\n\nProfile: Example Agency\nX: @example',
      },
    ])
  })

  test('bloque vacío o ausente: no inventa about', () => {
    const empty = processMalPeople(
      { html: fixture('staff-empty.html'), staffId: 7 },
      task
    )
    expect(empty.staffAbout ?? []).toEqual([])
    expect(empty.staffMedia).toHaveLength(1)
  })
})

describe('processMalCharacterPage: about del personaje (S5)', () => {
  test('texto entre el nombre y el primer bloque (anuncio / Voice Actors)', () => {
    const result = processMalCharacterPage(
      { html: fixture('character.html'), characterId: 5 },
      task
    )
    expect(result?.characterId).toBe(5)
    expect(result?.about).toBe(
      `Birthdate: June 26, 2044\nHeight: 185 cm (6' 1")\n\nExample Hero is a tall bounty hunter born on Mars.\n\nHe often says "whatever happens, happens".`
    )
  })

  test('sin descripción: about null', () => {
    const result = processMalCharacterPage(
      { html: fixture('character-empty.html'), characterId: 5 },
      task
    )
    expect(result?.about).toBeNull()
  })
})

describe('presets de about (S4, S5)', () => {
  test('staff: reusa la identidad de staff_image_hydration y ordena por relevancia', () => {
    const t = getMissingTarget('staff-about-missing')
    expect(t.source).toBe('malPeople')
    expect(t.taskType).toBe('staff_image_hydration')
    expect(t.entityId(42)).toBe('staff_image_42')
    expect(t.payload(42)).toEqual({ staffId: 42 })
    const { sql: text } = dialect.sqlToQuery(candidatesSql(t, undefined))
    expect(text).toContain('FROM staff s')
    expect(text).toContain("s.about IS NULL OR s.about = ''")
    expect(text).toContain('anime_staff')
    expect(text).toContain('DESC NULLS LAST')
  })

  test('personajes: tarea propia, solo ids de MAL, ordenados por relevancia', () => {
    const t = getMissingTarget('character-about-missing')
    expect(t.source).toBe('malCharacterPage')
    expect(t.taskType).toBe('character_about_hydration')
    expect(t.entityId(42)).toBe('character_about_42')
    expect(t.payload(42)).toEqual({ characterId: 42 })
    const { sql: text } = dialect.sqlToQuery(candidatesSql(t, undefined))
    expect(text).toContain('FROM character c')
    expect(text).toContain("c.about IS NULL OR c.about = ''")
    expect(text).toContain('c.mal_id < 1000000000')
    expect(text).toContain('anime_character')
  })

  test('los presets de T2 siguen igual', () => {
    expect(getMissingTarget('mal-details-missing').entityId(9)).toBe(
      'mal_details_9'
    )
  })
})

describe('fan-out de MAL HTML sobre proxies (S4, S7)', () => {
  test('cuota por IP unificada en 40/min', () => {
    expect(SOURCE_HOSTS.malHtml?.limits.perMinute).toBe(40)
    expect(SOURCE_HOSTS.malPeople?.limits.perMinute).toBe(40)
    expect(SOURCE_HOSTS.malCharacterPage?.limits.perMinute).toBe(40)
    for (const name of ['malHtml', 'malPeople', 'malCharacterPage']) {
      expect(getSourceConfig(name).rateLimit.perMinute).toBe(40)
    }
  })

  test('backfill: workers por defecto dimensionados al pool y sobrescribibles por env', () => {
    process.env.SCRAPER_MODE = 'backfill'
    try {
      expect(getSourceConfig('malPeople').maxWorkers).toBe(100)
      expect(getSourceConfig('malCharacterPage').maxWorkers).toBe(100)
      process.env.MAL_PEOPLE_MAX_WORKERS = '60'
      expect(getSourceConfig('malPeople').maxWorkers).toBe(60)
    } finally {
      delete process.env.SCRAPER_MODE
      delete process.env.MAL_PEOPLE_MAX_WORKERS
    }
  })
})
