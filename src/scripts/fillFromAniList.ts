import { existsSync } from 'node:fs'
/**
 * Fills empty staff and character fields from AniList, by exact id.
 *
 * Usage: bun src/scripts/fillFromAniList.ts --sample | --run [--allow-remote]
 *
 * `--sample` asks for 20 pages and writes nothing to the database. `--run`
 * fills; pages are cached under `.cache/anilist-fill`, so it resumes, and a
 * second run writes nothing. A file named `pause` there holds the requests.
 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { CONFIG } from '../config/config.js'
import { type Kind, createFillClient } from '../libs/anilist-fill/client.js'
import type { Record_ } from '../libs/anilist-fill/map.js'
import { type Outcome, applyPage } from '../libs/anilist-fill/store.js'
import { type Person, loadPeople } from '../libs/anilist-fill/targets.js'
import { assertLocalDatabase } from '../libs/wikidata-facts/args.js'

const DIR = '.cache/anilist-fill'
const SIZE = 50

interface Page {
  kind: Kind
  key: string
  wave: number
  people: Person[]
}

const readJson = async <T>(file: string): Promise<T | null> =>
  existsSync(file) ? (JSON.parse(await readFile(file, 'utf8')) as T) : null

/** Links under review, without the ones whose picture proved them. */
const excludedIds = async () => {
  const text = await readFile('.cache/one-word-links-review.tsv', 'utf8')
  const checked = await readJson<{ proven: number[] }>(
    `${DIR}/links-check.json`
  )
  const proven = new Set(checked?.proven)
  return new Set(
    text
      .split('\n')
      .slice(1)
      .map((l) => Number(l.split('\t')[0]))
      .filter((id) => !proven.has(id))
  )
}

const main = async () => {
  const argv = process.argv.slice(2)
  const run = argv.includes('--run')
  const known = ['--run', '--sample', '--allow-remote']
  if (argv.some((a) => !known.includes(a)) || run === argv.includes('--sample'))
    throw new Error('Use --sample or --run')
  assertLocalDatabase(CONFIG.DATABASE_URL, argv.includes('--allow-remote'))
  const { db, closeDb } = await import('../libs/db.js')
  try {
    await mkdir(`${DIR}/pages`, { recursive: true })
    let plan = await readJson<{ pages: Page[]; rest?: boolean }>(
      `${DIR}/plan.json`
    )
    // Ids move as links are checked: pages keep their cache, and a person no
    // page holds with today's id goes on a new one.
    const excluded = await excludedIds()
    plan ??= { pages: [] }
    const open = new Map<string, number>()
    for (const kind of ['staff', 'characters'] as const) {
      const people = await loadPeople(db, kind, excluded)
      for (const p of people) open.set(kind + p.id, p.anilistId)
      const planned = new Set(
        plan.pages
          .filter((p) => p.kind === kind)
          .flatMap((p) => p.people.map((x) => `${x.id}:${x.anilistId}`))
      )
      for (const wave of [0, 1, 2]) {
        const mine = people.filter(
          (p) => p.wave === wave && !planned.has(`${p.id}:${p.anilistId}`)
        )
        const next = plan.pages.filter(
          (p) => p.kind === kind && p.wave === wave
        ).length
        for (let i = 0; i < mine.length; i += SIZE)
          plan.pages.push({
            kind,
            key: `${kind}-${wave}-${next + i / SIZE}`,
            wave,
            people: mine
              .slice(i, i + SIZE)
              .map(({ id, anilistId }) => ({ id, anilistId })),
          })
      }
    }
    await writeFile(`${DIR}/plan.json`, JSON.stringify(plan))
    const of = (wave: number) => plan!.pages.filter((p) => p.wave === wave)
    // Spread from the most to the least known.
    const spread = (pages: Page[], n: number) =>
      Array.from(
        { length: n },
        (_, i) => pages[Math.floor((i * (pages.length - 1)) / (n - 1))]!
      )
    const sample = [
      ...spread(of(0), 10),
      ...spread(of(1), 5),
      ...spread(of(2), 5),
    ]
    const client = createFillClient()
    let requests = 0
    const records = async (page: Page) => {
      const file = `${DIR}/pages/${page.key}.json`
      const cached = await readJson<Record_[]>(file)
      if (cached) return cached
      while (existsSync(`${DIR}/pause`)) await Bun.sleep(10_000)
      requests++
      const got = (await client.page(
        page.kind,
        page.people.map((p) => p.anilistId)
      )) as Record_[]
      await writeFile(file, JSON.stringify(got))
      return got
    }
    const total: Record<string, Outcome & { asked: number; found: number }> = {}
    const undo = `${DIR}/undo-${new Date().toISOString().replace(/\W/g, '-')}.jsonl`
    const handle = async (page: Page, write: boolean) => {
      const got = await records(page)
      const people = page.people.filter(
        (p) => open.get(page.kind + p.id) === p.anilistId
      )
      const out = await applyPage(db, page.kind, people, got, {
        write,
        saveUndo: (line) => appendFile(undo, line, { flush: true }),
      })
      const sum = (total[`${page.kind}-${page.wave}`] ??= {
        asked: 0,
        found: 0,
        rows: 0,
        filled: {},
        mismatches: [],
      })
      sum.asked += people.length
      sum.found += got.length
      sum.rows += out.rows
      sum.mismatches.push(...out.mismatches)
      for (const [c, n] of Object.entries(out.filled))
        sum.filled[c] = (sum.filled[c] ?? 0) + n
    }
    const report = async () => {
      const mismatches = Object.values(total).flatMap((t) => t.mismatches)
      await writeFile(
        `${DIR}/mismatches-${run ? 'run' : 'sample'}.tsv`,
        ['id\tanilist_id\tours\ttheirs']
          .concat(
            mismatches.map((m) =>
              [m.id, m.anilistId, m.ours, m.theirs].join('\t')
            )
          )
          .join('\n') + '\n'
      )
      const counts = Object.fromEntries(
        Object.entries(total).map(([k, v]) => [
          k,
          { ...v, mismatches: v.mismatches.length },
        ])
      )
      console.log(JSON.stringify({ requests, counts }))
    }
    if (!run) {
      for (const page of sample) await handle(page, false)
      return await report()
    }
    if (plan.rest === undefined) {
      for (const page of sample.filter((p) => p.wave === 2))
        await handle(page, false)
      const s = total['characters-2']
      plan.rest = Boolean(s && s.rows / s.asked >= 0.05)
      console.log(
        `rest of the characters: ${plan.rest} (${s?.rows}/${s?.asked})`
      )
      delete total['characters-2']
      await writeFile(`${DIR}/plan.json`, JSON.stringify(plan))
    }
    const pages = plan.pages.filter((p) => p.wave !== 2 || plan!.rest)
    for (const [i, page] of pages.entries()) {
      await handle(page, true)
      if (i % 100 === 99) console.log(`page ${i + 1}/${pages.length}`)
    }
    await report()
  } finally {
    await closeDb()
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
