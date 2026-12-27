import type { FactKind } from '../../types/wikidataFacts.js'

export interface FactsArgs {
  dry: boolean
  limit?: number
  only: (FactKind | 'artist')[]
  fresh: boolean
  allowRemote: boolean
  gapMs: number
}

const KINDS: FactsArgs['only'] = ['staff', 'character', 'producer', 'artist']

const positive = (flag: string, value: string | undefined): number => {
  const n = Number(value)
  if (!Number.isInteger(n) || n <= 0) throw new Error(`Invalid ${flag}`)
  return n
}

export const parseArgs = (argv: readonly string[]): FactsArgs => {
  const args: FactsArgs = {
    dry: false,
    only: [...KINDS],
    fresh: false,
    allowRemote: false,
    gapMs: 1_000,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry') args.dry = true
    else if (arg === '--fresh') args.fresh = true
    else if (arg === '--allow-remote') args.allowRemote = true
    else if (arg === '--limit') args.limit = positive(arg, argv[++i])
    else if (arg === '--gap-ms') args.gapMs = positive(arg, argv[++i])
    else if (arg === '--only') {
      const parts = (argv[++i] ?? '').split(',').filter(Boolean)
      if (
        parts.length === 0 ||
        parts.some((p) => !KINDS.includes(p as FactsArgs['only'][number]))
      )
        throw new Error(`Invalid --only: ${parts.join(',') || '(empty)'}`)
      args.only = parts as FactsArgs['only']
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const PROTOCOLS = new Set(['postgres:', 'postgresql:'])

/** Every host the driver could connect to (URL, `host`, `hostaddr`). */
const hostsOf = ({ hostname, searchParams }: URL): string[] =>
  [
    ...(hostname ? [decodeURIComponent(hostname)] : []),
    ...[...searchParams]
      .filter(([key]) => /^host(addr)?$/i.test(key))
      .map(([, value]) => value),
  ].flatMap((value) => value.split(','))

/** Refuses a database that is not on this machine; refuses when in doubt. */
export const assertLocalDatabase = (url: string, allowRemote: boolean) => {
  if (allowRemote) return
  let hosts: string[] = []
  try {
    const parsed = new URL(url)
    if (PROTOCOLS.has(parsed.protocol)) hosts = hostsOf(parsed)
  } catch {
    // Unparseable: refused below without echoing the URL (credentials).
  }
  const remote = hosts.filter((host) => !LOCAL_HOSTS.has(host))
  if (hosts.length === 0 || remote.length > 0) {
    throw new Error(
      `Refusing non-local database host "${remote.join(',')}" (pass --allow-remote)`
    )
  }
}

/** Resume marks and cached answers of one server's database. */
export const cacheDirFor = (url: string): string => {
  const { hostname, port, pathname, searchParams } = new URL(url)
  const last = (key: string) => searchParams.getAll(key).at(-1)
  const key = [
    last('host') || hostname,
    last('port') || port || '5432',
    pathname.slice(1),
  ]
    .map((part) => part.replace(/[^\w.-]+/g, '_'))
    .join('_')
  return `.cache/wikidata-facts/${key}`
}
