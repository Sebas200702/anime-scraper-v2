import {
  CHAPTER_URL_PATH,
  COMIC_SLUG,
  FMTEAM_API,
  FMTEAM_ORIGIN,
  type FmTeamCatalogEntry,
  parseFmTeamCatalog,
  parseFmTeamChapters,
  parseFmTeamPages,
} from './fmteam-parsers.js'
import { guardProvider } from './run-provider.js'
import {
  SiteClient,
  type SiteClientOptions,
  isSourceEnabled,
} from './site-client.js'
import { pickMangaMatch } from './title-match.js'
import type {
  MangaLookup,
  MangaPages,
  MangaSeriesRef,
  MangaSourceProvider,
  RawMangaChapter,
} from './types.js'

export const FMTEAM_ID = 'fmteam'
const LANGUAGE = 'fr'
const CATALOG_TTL_MS = 60 * 60 * 1000

export interface FmTeamProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
  readonly now?: () => number
}

/**
 * FMTeam (fr): public JSON API. The full catalog endpoint (`/api/comics`) is
 * cached in memory for 1 hour so repeat lookups never re-download it.
 */
export class FmTeamProvider implements MangaSourceProvider {
  readonly id = FMTEAM_ID
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient
  private readonly now: () => number
  private catalogCache: { entries: FmTeamCatalogEntry[]; expiresAt: number } | undefined

  constructor(options: FmTeamProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('FMTEAM')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.now = options.now ?? (() => Date.now())
    this.client = new SiteClient({ ...options, id: FMTEAM_ID })
  }

  private async getCatalog(): Promise<FmTeamCatalogEntry[]> {
    if (this.catalogCache !== undefined && this.now() < this.catalogCache.expiresAt) {
      return this.catalogCache.entries
    }
    const body = await this.client.json(`${FMTEAM_API}/comics`)
    const entries = parseFmTeamCatalog(body)
    if (entries.length > 0) {
      this.catalogCache = { entries, expiresAt: this.now() + CATALOG_TTL_MS }
    }
    return entries
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      const catalog = await this.getCatalog()
      const match = pickMangaMatch(catalog, lookup.titles, {
        year: lookup.year,
        type: lookup.type,
      })
      return match && COMIC_SLUG.test(match.ref) ? match : undefined
    })
  }

  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    return guardProvider(this.id, 'listChapters', [], async () => {
      if (!this.enabled || !languages.includes(LANGUAGE)) return []
      if (!COMIC_SLUG.test(series.ref)) return []
      const body = await this.client.json(
        `${FMTEAM_API}/comics/${encodeURIComponent(series.ref)}`
      )
      return parseFmTeamChapters(body).map(
        ({ language, number, ref, title }) => ({
          language,
          number,
          ref,
          ...(title !== undefined ? { title } : {}),
        })
      )
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !CHAPTER_URL_PATH.test(ref)) return undefined
      const body = await this.client.json(`${FMTEAM_API}${ref}`)
      const pages = parseFmTeamPages(body).map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: `${FMTEAM_ORIGIN}/` } }
    })
  }
}
