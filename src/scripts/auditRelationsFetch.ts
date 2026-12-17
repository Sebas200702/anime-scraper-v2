/**
 * Auditoría de `anime_relation` — etapa 1: descarga las relaciones de MAL
 * (HTML de `/anime/{id}`) a través de una lista de proxies y las guarda como
 * NDJSON reanudable. No toca la base de datos ni escribe en el catálogo.
 *
 * Uso:
 *   bun src/scripts/auditRelationsFetch.ts --ids <anime.md> --proxies <a.txt> \
 *     [--proxies <b.txt>] --out <relations-mal.ndjson> \
 *     [--limit 50] [--offset 0] [--concurrency 60]
 *
 * Los proxies son de terceros: solo se usan contra MAL público (sin
 * credenciales) y el HTML se parsea, nunca se escribe tal cual.
 */
import { appendFile, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { FetchError, fetcher } from '../libs/fetcher.js'
import { normalizeProxy } from '../libs/transport.js'
import * as cheerio from 'cheerio'

const args = process.argv.slice(2)
const flag = (name: string): string[] => {
  const values: string[] = []
  args.forEach((arg, index) => {
    if (arg === `--${name}` && args[index + 1]) values.push(args[index + 1]!)
  })
  return values
}
const one = (name: string, fallback: string): string =>
  flag(name)[0] ?? fallback

const idsFile = one('ids', '')
const outFile = one('out', '')
const limit = Number(one('limit', '0'))
const offset = Number(one('offset', '0'))
const concurrency = Number(one('concurrency', '60'))
const perProxyGapMs = Number(one('gap', '1500'))
if (!idsFile || !outFile || flag('proxies').length === 0) {
  console.error('Missing --ids, --out or --proxies')
  process.exit(1)
}

/** `ip:port:user:pass` (Webshare) o `user:pass@ip:port` o `ip:port`. */
const toProxyUrl = (line: string): string | null => {
  const token = line.trim()
  if (!token) return null
  if (token.includes('@') || token.includes('://')) {
    return normalizeProxy(token)
  }
  const parts = token.split(':')
  if (parts.length === 4) {
    const [host, port, user, pass] = parts
    return normalizeProxy(`${user}:${pass}@${host}:${port}`)
  }
  return normalizeProxy(token)
}

const loadProxies = async (): Promise<string[]> => {
  const urls = new Set<string>()
  for (const file of flag('proxies')) {
    for (const line of (await readFile(file, 'utf8')).split(/\r?\n/)) {
      const url = toProxyUrl(line)
      if (url) urls.add(url)
    }
  }
  return [...urls]
}

const loadIds = async (): Promise<number[]> => {
  const ids: number[] = []
  for (const line of (await readFile(idsFile, 'utf8')).split('\n')) {
    const match = /^\|\s*(\d+)\s*\|/.exec(line)
    if (match) ids.push(Number(match[1]))
  }
  return ids
}

const loadDone = async (): Promise<Set<number>> => {
  const done = new Set<number>()
  if (!existsSync(outFile)) return done
  for (const line of (await readFile(outFile, 'utf8')).split('\n')) {
    if (!line) continue
    try {
      const row = JSON.parse(line) as { id: number; error?: string }
      if (!row.error) done.add(row.id)
    } catch {
      // línea truncada: se vuelve a pedir
    }
  }
  return done
}

interface ParsedRelation {
  type: string
  relatedMalId: number
}

/**
 * MAL parte "Related Entries" en dos bloques: tiles (`div.entry`: Prequel,
 * Sequel, Adaptation…) y una tabla (`table.entries-table`: Side Story,
 * Alternative Version, Character, Other…). `parseMalRelations` del scraper
 * solo lee los tiles; la auditoría necesita ambos.
 */
const parseAllMalRelations = (html: string): ParsedRelation[] => {
  const $ = cheerio.load(html)
  const out: ParsedRelation[] = []
  $('div.related-entries div.entry').each((_, el) => {
    const $entry = $(el)
    const type = $entry
      .find('div.relation')
      .text()
      .trim()
      .split('(')[0]
      ?.replace(/\s+/g, ' ')
      .trim()
    const href = $entry
      .find('div.title a[href*="/anime/"]')
      .first()
      .attr('href')
    const relatedMalId = Number(href?.match(/\/anime\/(\d+)/)?.[1])
    if (type && Number.isInteger(relatedMalId)) out.push({ type, relatedMalId })
  })
  $('div.related-entries table.entries-table tr').each((_, row) => {
    const $row = $(row)
    const type = $row
      .find('td')
      .first()
      .text()
      .replace(/[:\s]+$/g, '')
      .trim()
    $row.find('ul.entries a[href*="/anime/"]').each((__, link) => {
      const relatedMalId = Number(
        $(link)
          .attr('href')
          ?.match(/\/anime\/(\d+)/)?.[1]
      )
      if (type && Number.isInteger(relatedMalId))
        out.push({ type, relatedMalId })
    })
  })
  return out
}

interface ProxySlot {
  url: string
  nextFreeAt: number
  failures: number
  dead: boolean
}

const main = async () => {
  const proxies = (await loadProxies()).map<ProxySlot>((url) => ({
    url,
    nextFreeAt: 0,
    failures: 0,
    dead: false,
  }))
  const done = await loadDone()
  let ids = (await loadIds()).filter((id) => !done.has(id))
  ids = ids.slice(offset, limit > 0 ? offset + limit : undefined)
  console.log(
    `proxies=${proxies.length} pending=${ids.length} done=${done.size}`
  )

  const queue = [...ids]
  let cursor = 0
  let ok = 0
  let failed = 0
  const kinds = new Map<string, number>()

  const pickProxy = async (): Promise<ProxySlot | undefined> => {
    for (;;) {
      const alive = proxies.filter((p) => !p.dead)
      if (alive.length === 0) return undefined
      const now = Date.now()
      const free = alive.filter((p) => p.nextFreeAt <= now)
      if (free.length > 0) {
        const slot = free[Math.floor(Math.random() * free.length)]!
        slot.nextFreeAt = now + perProxyGapMs
        return slot
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  const worker = async () => {
    for (;;) {
      const index = cursor++
      const id = queue[index]
      if (id === undefined) return
      let success = false
      let lastError = ''
      for (let attempt = 0; attempt < 5 && !success; attempt++) {
        const slot = await pickProxy()
        if (!slot) {
          lastError = 'no-proxies-left'
          break
        }
        try {
          const html = await fetcher<string>({
            url: `https://myanimelist.net/anime/${id}`,
            agent: slot.url,
            isJson: false,
            timeoutMs: 20_000,
            retry: { maxAttempts: 1 },
            headers: { Accept: 'text/html,application/xhtml+xml' },
          })
          if (typeof html !== 'string' || !html.includes('myanimelist')) {
            throw new FetchError({
              kind: 'invalid_body',
              url: 'myanimelist.net',
              message: 'unexpected body',
            })
          }
          const relations = parseAllMalRelations(html).map((r) => ({
            type: r.type,
            id: r.relatedMalId,
          }))
          await appendFile(outFile, `${JSON.stringify({ id, relations })}\n`)
          slot.failures = 0
          success = true
          ok++
        } catch (error) {
          const kind =
            error instanceof FetchError
              ? `${error.kind}${'status' in error ? `:${String((error as { status?: number }).status ?? '')}` : ''}`
              : 'unknown'
          lastError = kind
          kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
          // 404 de MAL: el anime ya no existe; es un dato, no un fallo de proxy.
          if (/404/.test(kind)) {
            await appendFile(outFile, `${JSON.stringify({ id, gone: true })}\n`)
            success = true
            ok++
            break
          }
          slot.failures++
          if (slot.failures >= 3) slot.dead = true
        }
      }
      if (!success) {
        failed++
        await appendFile(
          outFile,
          `${JSON.stringify({ id, error: lastError })}\n`
        )
      }
      const total = ok + failed
      if (total % 100 === 0) {
        const alive = proxies.filter((p) => !p.dead).length
        console.log(
          `progress ${total}/${queue.length} ok=${ok} failed=${failed} proxiesAlive=${alive}`
        )
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker))
  console.log(
    `done ok=${ok} failed=${failed} errorKinds=${JSON.stringify(Object.fromEntries(kinds))}`
  )
}

await main()
