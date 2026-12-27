/**
 * Drops AniList character links in doubt and takes the gender from the bio.
 * Dry by default; always writes the review lists.
 *
 * Usage: bun src/scripts/dropCharacterLinks.ts [--apply] [--out plan.json]
 *        [--keep id,id] [--allow-remote]
 *
 * `--keep` rows are listed for review and left as they are: their bio's
 * pronouns speak of someone else.
 * `--apply` saves the old values (links and genders) before it commits.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { CONFIG } from '../config/config.js'
import {
  dropLinks,
  loadOthers,
  loadPictures,
  loadSuspects,
} from '../libs/character-links/suspects.js'
import { assertLocalDatabase } from '../libs/wikidata-facts/args.js'

const tsv = (header: string, rows: unknown[][]) =>
  [header, ...rows.map((r) => r.join('\t'))].join('\n') + '\n'

const main = async () => {
  const argv = process.argv.slice(2)
  const out = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null
  const keep = argv.includes('--keep')
    ? argv[argv.indexOf('--keep') + 1]!
    : null
  const known = ['--apply', '--out', '--keep', '--allow-remote', out, keep]
  const wrong = argv.find((a) => !known.includes(a))
  if (wrong) throw new Error(`Unknown argument: ${wrong}`)
  assertLocalDatabase(CONFIG.DATABASE_URL, argv.includes('--allow-remote'))
  const { db, closeDb } = await import('../libs/db.js')
  try {
    const kept = new Set(keep?.split(',').map(Number))
    const found = await loadSuspects(db)
    const suspects = found.filter((s) => !kept.has(s.id))
    const others = [
      ...(await loadOthers(db)),
      ...found.filter((s) => kept.has(s.id)),
    ]
    const pictures = await loadPictures(db, suspects)
    const counts: Record<string, number> = {}
    for (const s of suspects) {
      const key = `${s.why}: ${s.gender} -> ${s.next}`
      counts[key] = (counts[key] ?? 0) + 1
    }
    console.log(
      JSON.stringify(
        {
          suspects: suspects.length,
          others: others.length,
          pictures: pictures.length,
          counts,
        },
        null,
        2
      )
    )
    if (out) await writeFile(out, JSON.stringify(suspects))
    if (!argv.includes('--apply')) return console.log('DRY RUN')
    await mkdir('.cache/character-links', { recursive: true })
    const stamp = new Date().toISOString().replace(/\W/g, '-')
    const undo = `.cache/character-links/undo-${stamp}.json`
    await writeFile(undo, JSON.stringify(suspects), { flush: true })
    await writeFile(
      '.cache/gender-suspect-pictures.tsv',
      tsv(
        'character_id\tname\tdropped_anilist_id',
        pictures.map((s) => [s.id, s.name, s.anilistId])
      )
    )
    await writeFile(
      '.cache/gender-contradictions-review.tsv',
      tsv(
        'character_id\tname\tgender\tanilist_id',
        others.map((o) => [o.id, o.name, o.gender ?? '', o.anilistId ?? ''])
      )
    )
    console.log(
      `dropped: ${await dropLinks(db, suspects)}\nold values: ${undo}`
    )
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
