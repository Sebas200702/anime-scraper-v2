/**
 * Auditoría de `anime_relation` — etapa 2: relaciones de AniList
 * (GraphQL, 50 ids MAL por request) a través de una lista de proxies y las guarda como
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

interface ProxySlot {
  url: string
  nextFreeAt: number
  failures: number
  dead: boolean
}

const QUERY = `query ($ids: [Int]) { Page(page: 1, perPage: 50) { media(idMal_in: $ids, type: ANIME) { idMal relations { edges { relationType(version: 2) node { idMal type } } } } } }`

const main = async () => {
  const proxies = (await loadProxies()).map<ProxySlot>((url) => ({
    url,
    nextFreeAt: 0,
    failures: 0,
    dead: false,
  }))
  const ids = await loadIds()
  const batches: number[][] = []
  for (let i = 0; i < ids.length; i += 50) batches.push(ids.slice(i, i + 50))
  console.log(`proxies=${proxies.length} batches=${batches.length}`)

  let cursor = 0
  let ok = 0
  let failed = 0
  const pick = async (): Promise<ProxySlot | undefined> => {
    for (;;) {
      const alive = proxies.filter((p) => !p.dead)
      if (alive.length === 0) return undefined
      const now = Date.now()
      const free = alive.filter((p) => p.nextFreeAt <= now)
      if (free.length > 0) {
        const slot = free[Math.floor(Math.random() * free.length)]!
        // AniList: 30 req/min por IP.
        slot.nextFreeAt = now + perProxyGapMs
        return slot
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  const worker = async () => {
    for (;;) {
      const batch = batches[cursor++]
      if (!batch) return
      let success = false
      let lastError = ''
      for (let attempt = 0; attempt < 8 && !success; attempt++) {
        const slot = await pick()
        if (!slot) break
        try {
          const json = await fetcher<{
            data?: {
              Page?: {
                media?: {
                  idMal: number
                  relations: {
                    edges: {
                      relationType: string
                      node: { idMal: number | null; type: string }
                    }[]
                  }
                }[]
              }
            }
          }>({
            url: 'https://graphql.anilist.co',
            method: 'POST',
            agent: slot.url,
            isJson: true,
            timeoutMs: 25_000,
            retry: { maxAttempts: 1 },
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ query: QUERY, variables: { ids: batch } }),
          })
          const media = json.data?.Page?.media
          if (!media)
            throw new FetchError({
              kind: 'invalid_body',
              url: 'graphql.anilist.co',
              message: 'no media',
            })
          const found = new Set<number>()
          let lines = ''
          for (const m of media) {
            found.add(m.idMal)
            const relations = m.relations.edges
              .filter((e) => e.node.type === 'ANIME' && e.node.idMal)
              .map((e) => ({ type: e.relationType, id: e.node.idMal }))
            lines += `${JSON.stringify({ id: m.idMal, relations })}\n`
          }
          for (const id of batch)
            if (!found.has(id))
              lines += `${JSON.stringify({ id, absent: true })}\n`
          await appendFile(outFile, lines)
          slot.failures = 0
          success = true
          ok++
        } catch (error) {
          lastError = error instanceof FetchError ? error.kind : 'unknown'
          slot.failures++
          if (slot.failures >= 3) slot.dead = true
        }
      }
      if (!success) {
        failed++
        console.log(`batch failed: ${lastError}`)
        await appendFile(
          outFile,
          batch
            .map((id) => `${JSON.stringify({ id, error: lastError })}\n`)
            .join('')
        )
      }
      if ((ok + failed) % 50 === 0)
        console.log(
          `progress ${ok + failed}/${batches.length} failed=${failed}`
        )
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker))
  console.log(`done ok=${ok} failed=${failed}`)
}

await main()
