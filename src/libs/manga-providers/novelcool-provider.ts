import { NovelCoolClient, isSeriesPath } from './novelcool-client.js'
import {
  NOVELCOOL_HOSTS,
  NOVELCOOL_ID,
  NOVELCOOL_MAX_SEARCH_TITLES,
  isNovelCoolEnabled,
  novelCoolOrigin,
} from './novelcool-constants.js'
import {
  parseAnyChapterPath,
  parseChapterOptions,
} from './novelcool-parsers.js'
import {
  type NovelCoolSeriesState,
  decodeState,
  encodeState,
} from './novelcool-state.js'
import { guardProvider } from './run-provider.js'
import type {
  MangaLookup,
  MangaPages,
  MangaSeriesRef,
  MangaSourceProvider,
  RawMangaChapter,
} from './types.js'

export { NOVELCOOL_ID }

const CHAPTER_REF = /^([a-z]+):(\/chapter\/[^\s"<>?#/]+\/\d+)$/
const SUBDOMAINS: readonly string[] = Object.values(NOVELCOOL_HOSTS)
const ENGLISH_HOST = NOVELCOOL_HOSTS.en ?? 'www'

export interface NovelCoolProviderOptions {
  readonly fetchImpl?: typeof fetch
  readonly enabled?: boolean
  readonly intervalMs?: number
}

/**
 * NovelCool aggregator: per-language subdomains, HTML search, chapter list
 * read from the reader `<select>`, images served 10 per request.
 */
export class NovelCoolProvider implements MangaSourceProvider {
  readonly id = NOVELCOOL_ID
  readonly contentFormat = 'images' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: NovelCoolClient

  constructor(options: NovelCoolProviderOptions = {}) {
    this.enabled = options.enabled ?? isNovelCoolEnabled()
    this.languages = this.enabled ? Object.keys(NOVELCOOL_HOSTS) : []
    this.client = new NovelCoolClient(options)
  }

  private async searchHost(subdomain: string, titles: readonly string[]) {
    return guardProvider(
      this.id,
      `search:${subdomain}`,
      undefined,
      async () => {
        const hit = await this.client.findSeries(subdomain, titles)
        return hit && { subdomain, ...hit }
      }
    )
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      const titles = lookup.titles
      // English host first; the other hosts only when it has no match.
      const english = await this.searchHost(ENGLISH_HOST, titles)
      const others = english
        ? []
        : await Promise.all(
            SUBDOMAINS.filter((host) => host !== ENGLISH_HOST).map((host) =>
              this.searchHost(host, titles)
            )
          )
      const hit = english ?? others.find((entry) => entry !== undefined)
      if (hit === undefined) return undefined
      const state: NovelCoolSeriesState = {
        titles: titles.slice(0, NOVELCOOL_MAX_SEARCH_TITLES),
        paths: { [hit.subdomain]: hit.ref },
      }
      return { ref: encodeState(state), title: hit.title }
    })
  }

  async listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    const state = this.enabled ? decodeState(series.ref) : undefined
    if (state === undefined) return []
    const targets = [...new Set(languages)].filter(
      (language) => NOVELCOOL_HOSTS[language] !== undefined
    )
    const lists = await Promise.all(
      targets.map((language) =>
        guardProvider(this.id, `listChapters:${language}`, [], () =>
          this.chaptersFor(language, state)
        )
      )
    )
    return lists.flat()
  }

  private async chaptersFor(
    language: string,
    state: NovelCoolSeriesState
  ): Promise<RawMangaChapter[]> {
    const subdomain = NOVELCOOL_HOSTS[language]
    if (subdomain === undefined) return []
    const seriesPath =
      state.paths[subdomain] ??
      (await this.client.findSeries(subdomain, state.titles))?.ref
    if (seriesPath === undefined || !isSeriesPath(seriesPath)) return []
    const anyChapter = parseAnyChapterPath(
      await this.client.get(subdomain, seriesPath)
    )
    if (anyChapter === undefined) return []
    const reader = await this.client.get(subdomain, anyChapter)
    return parseChapterOptions(reader).map(({ path, number, title }) => ({
      language,
      number,
      ref: `${subdomain}:${path}`,
      ...(title === undefined ? {} : { title }),
    }))
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      const match = this.enabled ? CHAPTER_REF.exec(ref) : null
      const subdomain = match?.[1]
      const path = match?.[2]
      if (subdomain === undefined || path === undefined) return undefined
      if (!SUBDOMAINS.includes(subdomain)) return undefined
      const urls = await this.client.readChapterImages(subdomain, path)
      const pages = urls.map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return {
        pages,
        headers: { Referer: `${novelCoolOrigin(subdomain)}/` },
      }
    })
  }
}
