import {
  DEFAULT_PER_PROXY,
  type GalleryKind,
  PROXY_MIN_GAP_MS,
} from './constants.js'

export interface GalleryArgs {
  kinds: GalleryKind[]
  dry: boolean
  limit: number | undefined
  perProxy: number
  gapMs: number
  /** Undefined = pool size x perProxy. */
  concurrency: number | undefined
  allCharacters: boolean
}

const ENTITY_KINDS: Record<string, GalleryKind[]> = {
  anime: ['anime'],
  characters: ['character'],
  people: ['people'],
  all: ['anime', 'character', 'people'],
}

const positiveInt = (raw: string | undefined, name: string): number => {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1)
    throw new Error(`--${name} needs a positive integer (got ${raw})`)
  return value
}

/** `--entity anime|characters|people|all --dry --limit N --concurrency N --per-proxy N --gap-ms N --all-characters` */
export const parseGalleryArgs = (argv: string[]): GalleryArgs => {
  const valueOf = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`)
    return index >= 0 ? argv[index + 1] : undefined
  }

  const entity = valueOf('entity') ?? 'all'
  const kinds = ENTITY_KINDS[entity]
  if (!kinds)
    throw new Error(
      `--entity must be anime|characters|people|all (got ${entity})`
    )

  const limit = valueOf('limit')
  const concurrency = valueOf('concurrency')
  const perProxy = valueOf('per-proxy')
  const gapMs = valueOf('gap-ms')
  return {
    kinds,
    dry: argv.includes('--dry'),
    limit: limit === undefined ? undefined : positiveInt(limit, 'limit'),
    concurrency:
      concurrency === undefined
        ? undefined
        : positiveInt(concurrency, 'concurrency'),
    perProxy:
      perProxy === undefined
        ? DEFAULT_PER_PROXY
        : positiveInt(perProxy, 'per-proxy'),
    gapMs:
      gapMs === undefined ? PROXY_MIN_GAP_MS : positiveInt(gapMs, 'gap-ms'),
    allCharacters: argv.includes('--all-characters'),
  }
}
