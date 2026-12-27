/** Flags shared by the refill scripts. */
import { readFileSync } from 'node:fs'

export interface RefillArgs {
  dry: boolean
  all: boolean
  /** Every media type the anime lacks, capped. */
  gaps: boolean
  ownOnly: boolean
  skipTvdb: boolean
  /** In the order given. Empty: no filter. */
  malIds: number[]
  limit: number | undefined
  /** Stop taking new targets after this long. */
  minutes: number | undefined
  concurrency: number
  out: string | null
  /** Dry runs only: ids found by a dry seed, `[{malId, tvdbId?, tmdbId?}]`. */
  overlay: { malId: number; tvdbId?: number; tmdbId?: number }[]
}

const positive = (raw: string, flag: string) => {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) throw new Error(`Invalid ${flag}`)
  return value
}

export const parseRefillArgs = (
  argv: readonly string[],
  read: (path: string) => string = (path) => readFileSync(path, 'utf8')
): RefillArgs => {
  const args: RefillArgs = {
    dry: false,
    all: false,
    gaps: false,
    ownOnly: false,
    skipTvdb: false,
    malIds: [],
    limit: undefined,
    minutes: undefined,
    concurrency: 0,
    out: null,
    overlay: [],
  }
  const flags = {
    '--dry': 'dry',
    '--all': 'all',
    '--gaps': 'gaps',
    '--own-only': 'ownOnly',
    '--skip-tvdb': 'skipTvdb',
  } as const
  const overlay = new Map<number, RefillArgs['overlay'][number]>()
  const ids = (text: string, flag: string) => {
    const list = text.split(/[\s,]+/).filter(Boolean)
    // An empty list must not mean "the whole catalogue".
    if (list.length === 0) throw new Error(`Empty ${flag}`)
    return list.map((value) => positive(value, flag))
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string
    if (arg in flags) {
      args[flags[arg as keyof typeof flags]] = true
      continue
    }
    const value = argv[++i] ?? ''
    if (!value) throw new Error(`Missing value or unknown argument: ${arg}`)
    if (arg === '--mal-id') args.malIds = ids(value, arg)
    else if (arg === '--ids-file') args.malIds = ids(read(value), arg)
    else if (arg === '--limit') args.limit = positive(value, arg)
    else if (arg === '--minutes') args.minutes = positive(value, arg)
    else if (arg === '--concurrency') args.concurrency = positive(value, arg)
    else if (arg === '--out') args.out = value
    else if (arg === '--overlay')
      for (const row of JSON.parse(read(value)) as RefillArgs['overlay'])
        overlay.set(row.malId, { ...overlay.get(row.malId), ...row })
    else throw new Error(`Unknown argument: ${arg}`)
  }
  args.overlay = [...overlay.values()]
  if (argv.includes('--overlay') && !args.dry)
    throw new Error('--overlay needs --dry')
  return args
}
