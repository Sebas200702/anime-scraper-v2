import type { FactKind } from '../../types/wikidataFacts.js'

export interface FactsArgs {
  dry: boolean
  limit?: number
  only: FactKind[]
  fresh: boolean
  allowRemote: boolean
  gapMs: number
}

const KINDS: FactKind[] = ['staff', 'character', 'producer']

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
        parts.some((p) => !KINDS.includes(p as FactKind))
      )
        throw new Error(`Invalid --only: ${parts.join(',') || '(empty)'}`)
      args.only = parts as FactKind[]
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Refuses a database that is not on this machine. */
export const assertLocalDatabase = (url: string, allowRemote: boolean) => {
  if (allowRemote) return
  const { hostname, searchParams } = new URL(url)
  const host = searchParams.get('host') ?? hostname
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing non-local database host "${host}" (pass --allow-remote)`
    )
  }
}
