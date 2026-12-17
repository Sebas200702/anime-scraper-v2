/**
 * Chapter and publication metadata of a manga, gathered in batch from
 * metadata APIs (MangaDex, MangaUpdates, MangaBaka).
 *
 * @remarks
 * Metadata only: nothing here is a reading link, a provider ref or page data.
 * Those stay in the on-demand reader (`libs/manga-providers`).
 */

export type MetadataSource = 'mangadex' | 'mangaupdates' | 'mangabaka'

/** External ids of one manga across the metadata sources. */
export interface MetadataIds {
  readonly mangabakaId?: number
  readonly mangaupdatesId?: number
  readonly mangadexId?: string
}

/** One observation about one chapter, from one source. */
export interface ChapterFact {
  /** Normalized exact decimal (`10`, `10.5`). */
  readonly number: string
  readonly source: Exclude<MetadataSource, 'mangabaka'>
  readonly volume?: string
  readonly title?: string
  readonly titleNative?: string
  /** `YYYY-MM-DD`. */
  readonly publishedAt?: string
  /** Release by an official publisher (MANGA Plus, Viz, ...). */
  readonly official?: boolean
  readonly publishedBy?: string
  readonly pageCount?: number
}

/** One volume cover (`manga_volume_info` row without the manga id). */
export interface VolumeFact {
  readonly volume: string
  readonly coverUrl: string
  readonly coverLocale?: string
}

export interface PublisherEntry {
  readonly name: string
  readonly type: string
}

/** Per-work publication facts; every field optional except the lists. */
export interface PublicationFacts {
  readonly finalVolume?: number
  readonly totalChapters?: number
  readonly latestChapter?: string
  readonly licensed?: boolean
  readonly scanlationCompleted?: boolean
  readonly animeStart?: string
  readonly animeEnd?: string
  readonly publishers: readonly PublisherEntry[]
  readonly magazines: readonly string[]
}

/** A merged `manga_chapter_info` row (without the manga id). */
export interface ChapterInfoRow {
  readonly number: string
  readonly volume: string | null
  readonly title: string | null
  readonly titleNative: string | null
  readonly publishedAt: string | null
  readonly publishedOfficial: boolean
  readonly publishedBy: string | null
  readonly pageCount: number | null
  readonly sources: string[]
}

/** A merged `manga_publication_info` row (without the manga id). */
export interface PublicationRow {
  readonly latestChapter: string | null
  readonly latestChapterAt: string | null
  readonly finalVolume: number | null
  readonly totalChapters: number | null
  readonly licensed: boolean | null
  readonly scanlationCompleted: boolean | null
  readonly animeStart: string | null
  readonly animeEnd: string | null
  readonly publishers: PublisherEntry[]
  readonly magazines: string[]
  readonly sources: string[]
}

/** Stored chapters this run proved false; upserts alone never remove them. */
export interface ChapterPurge {
  /** Split parts sold elsewhere and years typed as chapters. */
  readonly numbers: readonly string[]
  /** MangaUpdates answered with other works: its stored rows are not ours. */
  readonly foreignReleases: boolean
}

/** What the service gathered for one manga, before merging. */
export interface GatheredMetadata {
  readonly mangaId: number
  readonly ids: MetadataIds
  readonly chapters: readonly ChapterFact[]
  readonly volumes: readonly VolumeFact[]
  /** One entry per source that answered (MangaBaka, MangaUpdates). */
  readonly publication: readonly {
    readonly source: MetadataSource
    readonly facts: PublicationFacts
  }[]
  readonly purge?: ChapterPurge
}

/** Processor output: what the repository writes. */
export interface MangaMetadataResult {
  readonly mangaId: number
  readonly ids: MetadataIds
  readonly chapters: ChapterInfoRow[]
  readonly volumes: readonly VolumeFact[]
  readonly publication: PublicationRow | null
  readonly purge?: ChapterPurge
}

/** JSON transport, injected so parsers and tests never hit the network. */
export type GetJson = (
  url: string,
  init?: { readonly method?: 'GET' | 'POST'; readonly body?: unknown }
) => Promise<unknown>
