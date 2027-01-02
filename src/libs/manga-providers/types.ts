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
  readonly mangadexId?: string
  readonly mangaupdatesId?: number
  readonly mangabakaId?: number
  readonly year?: number
  readonly type?: string
  readonly status?: string
  readonly expectedChapters?: number
  readonly isAdult?: boolean
  /** Primary title first, then English/Japanese titles and synonyms. */
  readonly titles: readonly string[]
}

/** A series located on a provider; `ref` is opaque to everyone else. */
export interface MangaSeriesRef {
  readonly ref: string
  readonly title: string
  readonly year?: number | null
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

import type { MangaContentFormat, MangaMediaKind } from './media-format.js'

export type { MangaContentFormat, MangaMediaKind }

export interface MangaPages {
  readonly format?: MangaContentFormat
  readonly pages: readonly { readonly url: string }[]
  /** Prose paragraphs for `text`-format sources (e.g. light novels). */
  readonly text?: readonly string[]
  /** Headers the image fetch needs (e.g. `Referer`). */
  readonly headers?: Readonly<Record<string, string>>
}

export interface MangaSourceProvider {
  readonly id: string
  /** Content format served by this provider; defaults to `'images'`. */
  readonly contentFormat?: MangaContentFormat
  /**
   * Media kinds this provider can safely serve (`'comic'`, `'novel'`).
   * When omitted, derived from `contentFormat`: `'text'` -> `['novel']`,
   * `'images'` -> `['comic']`.
   */
  readonly supportedMediaKinds?: readonly MangaMediaKind[]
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
  /** Live snapshot: includes providers that settled after `first` resolved. */
  current?(): MangaResolveResult
}
