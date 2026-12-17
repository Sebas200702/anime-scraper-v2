/**
 * Contract for on-demand manga sources (MangaDex, MangaLivre, ...).
 *
 * @remarks
 * Providers never touch the database and never throw: any failure resolves to
 * `undefined` / `[]` and is logged as a warning (the reader stays silent).
 */

/** Series the caller wants chapters for (loaded from the `manga` row). */
export interface MangaLookup {
  readonly malId: number
  readonly anilistId?: number
  /** Primary title first, then English/Japanese titles and synonyms. */
  readonly titles: readonly string[]
}

/** A series located on a provider; `ref` is opaque to everyone else. */
export interface MangaSeriesRef {
  readonly ref: string
  readonly title: string
  /** Canonical languages the source lists for the series (optional hint). */
  readonly availableLanguages?: readonly string[]
}

/** One chapter as a provider reports it, before normalization. */
export interface RawMangaChapter {
  /** Canonical or provider language code (normalized by the registry). */
  readonly language: string
  /** Free-form chapter label/number (`232`, `10.5`, `Chapter 7`). */
  readonly number: string
  readonly title?: string
  /** Opaque key `getPages` needs (chapter id, URL path, ...). */
  readonly ref: string
  readonly pageCount?: number
  readonly groupName?: string
  /** Chapter lives on another site; it has no readable source here. */
  readonly external?: boolean
}

export interface MangaPages {
  readonly pages: readonly { readonly url: string }[]
  /** Headers the image fetch needs (e.g. `Referer`). */
  readonly headers?: Readonly<Record<string, string>>
}

export interface MangaSourceProvider {
  readonly id: string
  /** Canonical BCP-47 languages this provider can serve. */
  readonly languages: readonly string[]
  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined>
  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]>
  getPages(ref: string, language?: string): Promise<MangaPages | undefined>
}

/** A chapter after language/number normalization and dedupe. */
export interface NormalizedMangaChapter {
  readonly language: string
  /** Exact decimal (`10`, `10.5`), at most 2 fraction digits. */
  readonly number: string
  readonly title: string | null
  readonly sources: readonly NormalizedMangaSource[]
}

export interface NormalizedMangaSource {
  readonly provider: string
  readonly ref: string
  readonly pageCount: number | null
  readonly groupName: string | null
  readonly priority: number
}

export interface MangaResolveRequest {
  readonly malId: number
  readonly anilistId?: number
  readonly title?: string
  readonly synonyms?: readonly string[]
  readonly languages?: readonly string[]
}

export interface MangaResolveResult {
  readonly resolved: boolean
  readonly chaptersPromoted: number
  readonly providers: readonly string[]
  readonly complete: boolean
  readonly pendingProviders: readonly string[]
  /** Canonical languages that have at least one promoted chapter (additive). */
  readonly languages?: readonly string[]
}

export interface MangaResolveHandle {
  readonly first: Promise<MangaResolveResult>
  readonly full: Promise<MangaResolveResult>
}
