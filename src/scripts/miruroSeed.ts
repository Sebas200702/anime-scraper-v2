/**
 * Siembra `miruro_title` desde las páginas de catálogo de Miruro (S2).
 *
 * Flujo: páginas de listado (`/trending`, `/discover`) vía sidecar `POST
 * /fetch` → cards del payload de hydratación (`extractMiruroCards`) → por
 * título, respetando `--limit`: `/info/<token>/<slug>` vía sidecar →
 * `parseAnimeInfo` → `buildMiruroTitle` → upsert por `token` en
 * `miruro_title` (idempotente: en conflicto se actualizan conteos/domain/
 * fetchedAt).
 *
 * Nunca silencioso: cada card sin slug y cada título que falla (fetch,
 * parseo, mapeo o upsert) se agrega al reporte final con código tipado. El
 * pacing de 2 s entre fetches de `/info` respeta al upstream (S7).
 *
 * Uso: bun src/scripts/miruroSeed.ts [--limit 30] [--dry]
 *                     [--sidecar-url http://127.0.0.1:8099]
 */
import { db } from '../libs/db.js'
import { FetchError, fetcher } from '../libs/fetcher.js'
import { extractMiruroCards } from '../libs/miruro/miruro-cards.js'
import type { MiruroCard } from '../libs/miruro/miruro-cards.js'
import { MiruroParseError } from '../libs/miruro/miruro-error.js'
import { parseAnimeInfo } from '../libs/miruro/miruro-info.js'
import { upsertMiruroTitle } from '../libs/miruro/miruro-store.js'
import { buildMiruroTitle } from '../libs/miruro/miruro-title.js'
import type { MiruroTitleInsert } from '../libs/miruro/miruro-types.js'

const MIRURO_ORIGIN = 'https://miruro.tv'
const MIRURO_DOMAIN = 'miruro.tv'
/** Listados que alimentan la siembra: trending primero (los mejor puestos). */
const LIST_PAGES = [`${MIRURO_ORIGIN}/trending`, `${MIRURO_ORIGIN}/discover`]
/** Pacing entre fetches de /info (be respectful con el upstream). */
const PACE_MS = 2000
/** Páginas /info grandes (~400 KB) a través del sidecar. */
const FETCH_TIMEOUT_MS = 30_000

type SeedStage = 'list' | 'card' | 'fetch' | 'parse' | 'map' | 'upsert'

interface SeedFailure {
  readonly stage: SeedStage
  readonly label: string
  readonly code: string
  readonly message: string
}

interface SidecarFetch {
  readonly status: number
  readonly url: string
  readonly html: string
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const flagValue = (flag: string): string | undefined => {
  const index = process.argv.indexOf(flag)
  return index === -1 ? undefined : process.argv[index + 1]
}

const limitArg = flagValue('--limit') ?? '30'
const limit = Number(limitArg)
if (!Number.isInteger(limit) || limit <= 0) {
  console.error(`--limit debe ser un entero > 0 (recibido: ${limitArg})`)
  process.exit(1)
}
const dry = process.argv.includes('--dry')
const sidecarUrl =
  flagValue('--sidecar-url') ??
  process.env.MIRURO_SIDECAR_URL ??
  'http://127.0.0.1:8099'

/**
 * El envelope tipado del sidecar viaja como snippet del FetchError (los
 * errores upstream llegan con HTTP 502 y body `{"error":{code,message}}`).
 */
const sidecarEnvelope = (
  snippet: string | undefined,
): { code: string; message: string } | null => {
  if (snippet === undefined) return null
  try {
    const parsed = JSON.parse(snippet) as {
      error?: { code?: string; message?: string }
    }
    if (parsed.error?.code === undefined) return null
    return { code: parsed.error.code, message: parsed.error.message ?? '' }
  } catch {
    return null
  }
}

const asFailure = (
  stage: SeedStage,
  label: string,
  error: unknown,
): SeedFailure => {
  if (error instanceof FetchError) {
    const envelope = sidecarEnvelope(error.snippet)
    return {
      stage,
      label,
      code: envelope?.code ?? error.kind,
      message: envelope === null ? error.message : `${envelope.message} (${error.message})`,
    }
  }
  if (error instanceof MiruroParseError) {
    return { stage, label, code: 'parse_error', message: error.message }
  }
  return {
    stage,
    label,
    code: 'error',
    message: error instanceof Error ? error.message : String(error),
  }
}

const fetchPage = async (url: string): Promise<string> => {
  const response = await fetcher<SidecarFetch>({
    url: `${sidecarUrl}/fetch`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    timeoutMs: FETCH_TIMEOUT_MS,
  })
  return response.html
}

const main = async () => {
  const failures: SeedFailure[] = []
  const cards: MiruroCard[] = []
  let listsOk = 0
  for (const pageUrl of LIST_PAGES) {
    try {
      const html = await fetchPage(pageUrl)
      cards.push(...extractMiruroCards(html))
      listsOk += 1
    } catch (error) {
      failures.push(asFailure('list', pageUrl, error))
    }
  }
  if (listsOk === 0) {
    console.log('✗ ninguna página de listado respondió; abortando la siembra')
    for (const failure of failures) {
      console.log(`  · [${failure.stage}/${failure.code}] ${failure.label}: ${failure.message}`)
    }
    process.exit(1)
  }

  // Deduplicación entre páginas: la primera aparición gana (trending primero).
  const seen = new Set<string>()
  const unique = cards.filter((card) => {
    if (seen.has(card.token)) return false
    seen.add(card.token)
    return true
  })
  // La ventana del `--limit` la consumen solo fetches de /info; las cards sin
  // slug que aparecen antes del corte se reportan (nunca silencio).
  const window: MiruroCard[] = []
  let noSlug = 0
  for (const card of unique) {
    if (window.length >= limit) break
    if (card.slug === null) {
      noSlug += 1
      failures.push({
        stage: 'card',
        label: `(sin slug) · ${card.token}`,
        code: 'no_slug',
        message: 'la card no trae animeschedule; no se puede mintear /info',
      })
      continue
    }
    window.push(card)
  }
  console.log(
    `listas ${listsOk}/${LIST_PAGES.length} · cards ${cards.length} · únicas ${unique.length} · sin slug ${noSlug} · ventana ${window.length}`,
  )

  const rows: MiruroTitleInsert[] = []
  for (const [index, card] of window.entries()) {
    const label = `${card.slug} · ${card.token}`
    if (index > 0) await sleep(PACE_MS)
    const infoUrl = `${MIRURO_ORIGIN}/info/${card.token}/${card.slug}`
    try {
      const html = await fetchPage(infoUrl)
      let parsed
      try {
        parsed = parseAnimeInfo(html, card.token)
      } catch (error) {
        failures.push(asFailure('parse', label, error))
        continue
      }
      try {
        rows.push(buildMiruroTitle(parsed, MIRURO_DOMAIN))
      } catch (error) {
        failures.push(asFailure('map', label, error))
        continue
      }
    } catch (error) {
      failures.push(asFailure('fetch', label, error))
    }
  }

  let upserted = 0
  if (dry) {
    console.log(JSON.stringify(rows, null, 2))
  } else {
    for (const row of rows) {
      try {
        await upsertMiruroTitle(db, row)
        upserted += 1
      } catch (error) {
        failures.push(asFailure('upsert', `${row.slug} · ${row.token}`, error))
      }
    }
  }

  console.log(
    `✓ miruro seed${dry ? ' (dry)' : ''}: /info ${rows.length}/${window.length} · ${dry ? 'sin upsert' : `upserts ${upserted}`} · fallos ${failures.length}`,
  )
  for (const failure of failures) {
    console.log(`  · [${failure.stage}/${failure.code}] ${failure.label}: ${failure.message}`)
  }
  process.exit(0)
}

await main()
