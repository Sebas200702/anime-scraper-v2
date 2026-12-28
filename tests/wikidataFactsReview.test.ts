import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSparqlClient } from '../src/libs/images/wikidata/client.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../src/libs/images/wikidata/state.js'
import {
  assertLocalDatabase,
  cacheDirFor,
} from '../src/libs/wikidata-facts/args.js'
import {
  ABOUT_BIRTHDAY_PATTERN,
  agreesWithBirthday,
} from '../src/libs/wikidata-facts/birthday.js'
import { exitCodeFor, runFacts } from '../src/libs/wikidata-facts/run.js'
import { collectStaffFacts } from '../src/repositories/anilistMedia/staffFacts.js'
import type { Entity } from '../src/types/wikidataFacts.js'
import { bindings, q } from './wikidataFactsFixtures.js'

const scratch = () => createJsonStore(mkdtempSync(join(tmpdir(), 'wdf-')))
const born = '1998-04-03T00:00:00Z'

describe('resume marks and cache are per server', () => {
  test('host, port and database; never credentials', () => {
    const dir = cacheDirFor('postgres://user:secret@127.0.0.1:5432/anidev')
    expect(dir).toBe('.cache/wikidata-facts/127.0.0.1_5432_anidev')
    expect(cacheDirFor('postgres://u:p@localhost:5433/anidev')).not.toBe(dir)
    expect(cacheDirFor('postgres://u:p@localhost/anidev')).toBe(
      '.cache/wikidata-facts/localhost_5432_anidev'
    )
    expect(
      cacheDirFor('postgres://u:p@localhost/anidev?host=db.example&port=6000')
    ).toBe('.cache/wikidata-facts/db.example_6000_anidev')
  })
})

describe('birth labels in `about`', () => {
  const lines = (about: string) =>
    [...about.matchAll(new RegExp(ABOUT_BIRTHDAY_PATTERN, 'gi'))].map(
      (m) => m[1]
    )

  test('markdown and bullet prefixes and suffixes', () => {
    for (const about of [
      '__Birthday__: April 3',
      '__Birthday:__ April 3',
      '**Birth date:** April 3',
      '* birthday: April 3',
      '- Birthday: April 3',
      '・Birthday: 03 Apr',
      'Birth: April 3',
      'Age: 1\nDate of Birth : 3 April',
    ]) {
      const found = lines(about)
      expect(found).toHaveLength(1)
      expect(agreesWithBirthday(born, found.join('\n'))).toBe(true)
    }
    expect(lines('Birthplace: Tokyo\n__Birth Name:__ X')).toEqual([])
  })

  test('every birth line must agree; an unreadable one skips', () => {
    expect(agreesWithBirthday(born, 'April 3\n1998')).toBe(true)
    expect(agreesWithBirthday(born, 'April 3\n1990')).toBe(false)
    expect(agreesWithBirthday(born, '__ T.C. 4745')).toBe(false)
    expect(agreesWithBirthday(born, '?')).toBe(false)
  })
})

describe('an unusable 200 answer is a failed query', () => {
  const bad = [
    '{}',
    '{"results":{}}',
    '{"results":{"bindings":[',
    '{"results":{"bindings":[]}}\njava.util.concurrent.TimeoutException',
  ]
  const headers = new Headers()

  test('not cached, not marked done, split and then skipped', async () => {
    for (const text of bad) {
      let calls = 0
      const store = scratch()
      const client = createSparqlClient({
        // The id list reads well; the facts do not.
        http: async (_url, options) => {
          if (!String(options?.body).includes('VALUES')) {
            const listed = Array.from({ length: 120 }, (_, i) => ({
              id: String(i + 1),
            }))
            return {
              status: 200,
              text: JSON.stringify(bindings(listed)),
              headers,
            }
          }
          calls++
          return { status: 200, text, headers }
        },
        store,
        gapMs: 0,
        requireBindings: true,
      })
      const processed = await createProcessedSet(store)
      const entities: Entity[] = Array.from({ length: 120 }, (_, i) => ({
        id: i + 1,
        malId: i + 1,
        anilistId: null,
        current: {},
      }))
      const report = await runFacts(['staff'], {
        client,
        processed,
        dry: false,
        store: { load: async () => entities, fill: async () => 0 },
      })
      expect(calls).toBe(3)
      expect(report.staff?.failedChunks).toBe(2)
      expect(processed.size()).toBe(0)
      expect(client.stats.cached).toBe(0)
      expect(exitCodeFor(report)).toBe(1)
    }
  })
})

describe('report', () => {
  test('exit code 0 without skipped chunks; AniList-only matches', async () => {
    const report = await runFacts(['staff'], {
      client: {
        query: async (query) =>
          bindings(
            query.includes('P4084')
              ? [{ item: q('Q1'), id: '1' }]
              : [
                  { item: q('Q1'), id: '91' },
                  { item: q('Q2'), id: '92' },
                ]
          ),
      },
      processed: await createProcessedSet(scratch()),
      dry: true,
      store: {
        load: async () => [
          { id: 1, malId: 1, anilistId: 91, current: {} },
          { id: 2, malId: 2, anilistId: 92, current: {} },
        ],
        fill: async () => 0,
      },
    })
    expect(report.staff).toMatchObject({ matched: 2, matchedByAnilistOnly: 1 })
    expect(exitCodeFor(report)).toBe(0)
  })
})

describe('local database guard sees every host pg could use', () => {
  const url = (rest: string) => `postgres://u:p@${rest}`

  test('refused', () => {
    for (const bad of [
      url('localhost/x?host=localhost&host=db.prod.example'),
      url('localhost/x?host=db.prod.example&host=localhost'),
      url('localhost/x?host=localhost,db.prod.example'),
      url('localhost,db.prod.example/x'),
      url('db.prod.example/x?host=localhost'),
      url('localhost/x?hostaddr=10.0.0.5'),
      url('localhost/x?host='),
      'postgres:///x',
      'not a url',
      '/var/run/postgresql x',
    ])
      expect(() => assertLocalDatabase(bad, false)).toThrow()
  })

  test('accepted', () => {
    for (const good of [
      url('localhost:5432/x'),
      url('[::1]/x'),
      url('127.0.0.1/x?host=localhost'),
    ])
      expect(() => assertLocalDatabase(good, false)).not.toThrow()
  })
})

describe('staff favourites', () => {
  test('a missing value is not written', () => {
    const facts = collectStaffFacts([
      { anilistId: 1, gender: null, favourites: undefined as never },
    ])
    expect(facts.favorites).toEqual([])
  })
})
