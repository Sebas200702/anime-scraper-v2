import { MAX_RATE } from '../images/authors/profile.js'

export interface RefreshArgs {
  dry: boolean
  allowRemote: boolean
  deadlineSeconds: number
  /** Most ids one step takes in this run. */
  limit?: number
  only?: string[]
  /** Author pictures, for a one-off over the backlog. */
  rate?: number
  dailyCap?: number
  drain?: boolean
  passes?: number
  /** Per cent. */
  minYield?: number
  /** Minutes. */
  gap?: number
}

const positive = (flag: string, value: string | undefined): number => {
  const n = Number(value)
  if (!Number.isInteger(n) || n <= 0) throw new Error(`Invalid ${flag}`)
  return n
}

export const parseRefreshArgs = (argv: readonly string[]): RefreshArgs => {
  const args: RefreshArgs = {
    dry: false,
    allowRemote: false,
    deadlineSeconds: 14_400,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry') args.dry = true
    else if (arg === '--allow-remote') args.allowRemote = true
    else if (arg === '--drain') args.drain = true
    else if (arg === '--passes') args.passes = positive(arg, argv[++i])
    else if (arg === '--min-yield') args.minYield = positive(arg, argv[++i])
    else if (arg === '--gap') args.gap = positive(arg, argv[++i])
    else if (arg === '--daily-cap') args.dailyCap = positive(arg, argv[++i])
    else if (arg === '--rate') {
      args.rate = positive(arg, argv[++i])
      if (args.rate > MAX_RATE) throw new Error('Invalid --rate')
    } else if (arg === '--deadline')
      args.deadlineSeconds = positive(arg, argv[++i])
    else if (arg === '--limit') args.limit = positive(arg, argv[++i])
    else if (arg === '--only') {
      args.only = (argv[++i] ?? '').split(',').filter(Boolean)
      if (!args.only.length) throw new Error('Invalid --only')
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}
