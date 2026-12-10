import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  isPlaceholderTitle,
  parseEpisodeListPage,
  parseMalAiredDate,
  pickEpisodeTitle,
} from '../src/libs/mal/episodeList.js'
import { candidatesSql } from '../src/libs/missingTasks/sql.js'
import { MISSING_TARGETS } from '../src/libs/missingTasks/targets.js'
import { processMalEpisodeTitles } from '../src/processors/malEpisodeTitles.js'
import { buildFillEpisodeTitlesSql } from '../src/repositories/malEpisodeTitles.js'
import { fetchMalEpisodeTitles } from '../src/services/malEpisodeTitles.js'
import type { ScrapingTask } from '../src/types/index.js'

const fixture = (name: string) =>
  readFileSync(
    new URL(`./fixtures/mal-episode-titles/${name}`, import.meta.url),
    'utf8'
  )
const dialect = new PgDialect()
const task = { payload: { animeId: 1 } } as unknown as ScrapingTask

describe('parseEpisodeListPage', () => {
  test('number, English, romaji, Japanese and aired date', () => {
    const { rows } = parseEpisodeListPage(fixture('episodes-page-1.html'))
    expect(rows).toHaveLength(3)
    expect(rows[0]).toEqual({
      number: 1,
      english: 'Asteroid Blues',
      romaji: 'Asteroid Blues',
      japanese: 'アステロイド・ブルース',
      aired: '1998-10-24',
    })
    // Entities are decoded; a different romaji stays separate.
    expect(rows[1]).toMatchObject({
      number: 2,
      english: 'Stray Dog Strut & Co.',
      romaji: 'Yamainu no Dance',
    })
    // Partial date is not an ISO date: never invent a day.
    expect(rows[2]?.aired).toBeNull()
  })

  test('live markup: "Romaji&nbsp;(日本語)" in one text node, no span.ml4', () => {
    const { rows } = parseEpisodeListPage(fixture('episodes-real.html'))
    expect(rows).toHaveLength(3)
    expect(rows[0]).toEqual({
      number: 1,
      english: 'Fullmetal Alchemist',
      romaji: 'Hagane no Renkinjutsushi',
      japanese: '鋼の錬金術師',
      aired: '2009-04-05',
    })
    expect(rows[1]).toMatchObject({
      english: 'The First Day',
      romaji: 'Hajimari no Hi',
      japanese: 'はじまりの日',
    })
  })

  test('missing English: romaji and Japanese survive', () => {
    const { rows } = parseEpisodeListPage(fixture('episodes-page-2.html'))
    expect(rows[0]).toEqual({
      number: 4,
      english: null,
      romaji: 'Gateway Shuffle',
      japanese: 'ゲートウェイ・シャッフル',
      aired: null,
    })
  })

  test('Japanese only', () => {
    const { rows } = parseEpisodeListPage(fixture('episodes-page-2.html'))
    expect(rows[1]).toEqual({
      number: 5,
      english: null,
      romaji: null,
      japanese: 'ボールルーム・ブリッツ',
      aired: '1999-01-02',
    })
  })

  test('page without a list has no rows', () => {
    expect(parseEpisodeListPage(fixture('episodes-empty.html')).rows).toEqual(
      []
    )
  })
})

describe('title preference and placeholders', () => {
  test('English > romaji > Japanese', () => {
    const base = { number: 1, aired: null }
    expect(
      pickEpisodeTitle({ ...base, english: 'E', romaji: 'R', japanese: 'J' })
    ).toBe('E')
    expect(
      pickEpisodeTitle({ ...base, english: null, romaji: 'R', japanese: 'J' })
    ).toBe('R')
    expect(
      pickEpisodeTitle({ ...base, english: null, romaji: null, japanese: 'J' })
    ).toBe('J')
    expect(
      pickEpisodeTitle({ ...base, english: null, romaji: null, japanese: null })
    ).toBeNull()
  })

  test('MAL own "Episode N" filler is not a title', () => {
    expect(
      pickEpisodeTitle({
        number: 7,
        english: 'Episode 7',
        romaji: 'Real Romaji',
        japanese: null,
        aired: null,
      })
    ).toBe('Real Romaji')
  })

  test('placeholder shape', () => {
    for (const t of [
      '',
      '  ',
      'Episode 12',
      'episode 3',
      'Complete Movie',
      'Untitled',
      'TBA',
      'OVA',
      'OAD',
      '#4',
      'Act 2',
    ])
      expect(isPlaceholderTitle(t)).toBe(true)
    for (const t of [
      'Asteroid Blues',
      'Episode 1: The Beginning',
      'Act of God',
      'OVA Time',
    ])
      expect(isPlaceholderTitle(t)).toBe(false)
  })

  test('aired date parsing', () => {
    expect(parseMalAiredDate('Oct 24, 1998')).toBe('1998-10-24')
    expect(parseMalAiredDate('N/A')).toBeNull()
    expect(parseMalAiredDate('1998')).toBeNull()
    expect(parseMalAiredDate('Feb 30, 1998')).toBeNull()
  })
})

describe('fetchMalEpisodeTitles (offline, injected fetch)', () => {
  test('follows ?offset= pages until a short page', async () => {
    const urls: string[] = []
    const pages = [
      fixture('episodes-page-1.html'),
      fixture('episodes-page-2.html'),
    ]
    const raw = await fetchMalEpisodeTitles(task, undefined, {
      pageSize: 3,
      pauseMs: 0,
      fetchPage: async (url) => {
        urls.push(url)
        return pages[urls.length - 1] ?? ''
      },
    })
    expect(urls).toEqual([
      'https://myanimelist.net/anime/1/_/episode',
      'https://myanimelist.net/anime/1/_/episode?offset=3',
    ])
    expect(raw).toMatchObject({ animeId: 1 })
    const result = processMalEpisodeTitles(raw, task)
    expect(result?.episodes.map((e) => e.number)).toEqual([1, 2, 3, 4, 5])
  })

  test('stops on an empty page and needs payload.animeId', async () => {
    let calls = 0
    const raw = await fetchMalEpisodeTitles(task, undefined, {
      pageSize: 3,
      pauseMs: 0,
      fetchPage: async () => {
        calls++
        return calls === 1
          ? fixture('episodes-page-1.html')
          : fixture('episodes-empty.html')
      },
    })
    expect(calls).toBe(2)
    expect(raw.pages).toHaveLength(2)
    await expect(
      fetchMalEpisodeTitles({ payload: {} } as unknown as ScrapingTask)
    ).rejects.toThrow('missing:animeId')
  })
})

describe('processMalEpisodeTitles', () => {
  test('maps each row to the preferred title and keeps aired; drops rows without title or date', () => {
    const raw = {
      animeId: 1,
      pages: [fixture('episodes-page-1.html'), fixture('episodes-page-2.html')],
    }
    const result = processMalEpisodeTitles(raw, task)
    expect(result).toEqual({
      animeId: 1,
      episodes: [
        { number: 1, title: 'Asteroid Blues', aired: '1998-10-24' },
        { number: 2, title: 'Stray Dog Strut & Co.', aired: '1998-10-31' },
        { number: 3, title: 'Honky Tonk Women', aired: null },
        { number: 4, title: 'Gateway Shuffle', aired: null },
        { number: 5, title: 'ボールルーム・ブリッツ', aired: '1999-01-02' },
      ],
    })
  })

  test('no rows -> null (nothing to write)', () => {
    expect(
      processMalEpisodeTitles(
        { animeId: 1, pages: [fixture('episodes-empty.html')] },
        task
      )
    ).toBeNull()
  })
})

describe('fill-only SQL', () => {
  const render = () =>
    dialect.sqlToQuery(
      buildFillEpisodeTitlesSql([
        { animeId: 1, number: 1, title: 'Asteroid Blues', aired: '1998-10-24' },
        { animeId: 1, number: 2, title: 'X', aired: null },
      ])
    )

  test('updates, never inserts; real titles guarded; aired only when NULL', () => {
    const { sql: text, params } = render()
    expect(text).not.toMatch(/insert/i)
    expect(text).toMatch(/UPDATE episode/)
    // title overwritten only when empty or placeholder-shaped
    expect(text).toMatch(/CASE WHEN btrim\(e\.title\) ~\* /)
    expect(text).toMatch(/ELSE e\.title END/)
    // aired kept when already set
    expect(text).toMatch(/aired = COALESCE\(e\.aired, v\.aired\)/)
    // rows are matched, not created
    expect(text).toMatch(/e\.anime_id = v\.anime_id AND e\.number = v\.number/)
    expect(params).toContain('Asteroid Blues')
    expect(params).toContain('1998-10-24')
  })

  test('the update is skipped for rows that are fully real (no touching real titles)', () => {
    const { sql: text } = render()
    expect(text).toMatch(
      /WHERE .*\(v\.title IS NOT NULL AND btrim\(e\.title\) ~\* /s
    )
    expect(text).toMatch(/OR \(v\.aired IS NOT NULL AND e\.aired IS NULL\)/)
  })
})

describe('preset episode-titles-mal', () => {
  const target = MISSING_TARGETS['episode-titles-mal']!

  test('is registered with the source/task identity', () => {
    expect(target).toBeDefined()
    expect(target.source).toBe('malEpisodeTitles')
    expect(target.taskType).toBe('episode_titles_hydration')
    expect(target.entityId(21)).toBe('episode_titles_21')
    expect(target.payload(21)).toEqual({ animeId: 21 })
  })

  test('SQL: members >= 1000, has placeholder/empty episode, members desc', () => {
    const { sql: text } = dialect.sqlToQuery(candidatesSql(target, undefined))
    expect(text).toMatch(/FROM anime a WHERE a\.members >= 1000/)
    expect(text).toMatch(
      /EXISTS \(SELECT 1 FROM episode e WHERE e\.anime_id = a\.mal_id AND btrim\(e\.title\) ~\* /
    )
    expect(text).toMatch(/ORDER BY a\.members DESC NULLS LAST/)
  })
})

describe('preset episode-titles-mal-all', () => {
  const target = MISSING_TARGETS['episode-titles-mal-all']!

  test('is registered with the same task identity as episode-titles-mal', () => {
    const base = MISSING_TARGETS['episode-titles-mal']!
    expect(target).toBeDefined()
    expect(target.source).toBe(base.source)
    expect(target.taskType).toBe(base.taskType)
    expect(target.entityId(21)).toBe('episode_titles_21')
    expect(target.payload(21)).toEqual({ animeId: 21 })
  })

  test('SQL: no members filter, excludes 404 types and done/skipped tasks', () => {
    const { sql: text } = dialect.sqlToQuery(candidatesSql(target, undefined))
    expect(text).not.toMatch(/members >=/)
    expect(text).toMatch(
      /a\.type IS NULL OR a\.type NOT IN \('Movie', 'OVA', 'Special', 'Music', 'PV', 'CM'\)/
    )
    expect(text).toMatch(/btrim\(e\.title\) ~\* /)
    expect(text).toMatch(
      /NOT EXISTS \(SELECT 1 FROM ingest\.task t WHERE t\.source = 'malEpisodeTitles'.*t\.status IN \('completed', 'skipped'\)\)/
    )
    expect(text).toMatch(/ORDER BY a\.members DESC NULLS LAST/)
  })

  test('--list prints the preset', async () => {
    const proc = Bun.spawn(
      ['bun', 'src/scripts/initializeMissingTasks.ts', '--list'],
      { stdout: 'pipe', stderr: 'pipe', env: { ...process.env } }
    )
    const out = await new Response(proc.stdout).text()
    expect(out).toMatch(/^episode-titles-mal-all: /m)
    expect(out).toMatch(/^episode-titles-mal: /m)
  })
})
