import type {
  AnimeInfo,
  Owner,
  OwnerKind,
  Provider,
  Verdict,
} from '../images/foreignArtwork/types.js'

/** An anime and the titles of its franchise. */
export interface AnimeContext {
  anime: AnimeInfo
  related: AnimeInfo[]
}

export interface GateDeps {
  loadContexts(ids: number[]): Promise<Map<number, AnimeContext>>
  /** `null`: the provider has no title with that id and kind. */
  loadOwner(
    provider: Provider,
    kind: OwnerKind,
    id: number
  ): Promise<Owner | null>
  log(line: string): void
}

export type Resolution =
  | {
      ok: true
      kind: OwnerKind
      owner: Owner
      verdict: Verdict
      /** A movie confirmed only as part of a franchise series. */
      borrowed: boolean
    }
  | { ok: false; kind: OwnerKind; owner: Owner | null; reason: string }

export interface ArtworkGate {
  /** Loads many anime at once; `resolve` then costs no query for them. */
  prime(malIds: number[]): Promise<void>
  /** `only`: the kind the caller already knows (from a URL or a record). */
  resolve(
    malId: number,
    provider: Provider,
    id: number,
    only?: OwnerKind
  ): Promise<Resolution>
  /** `resolve`, throwing a `SkippedTaskError` when the title is rejected. */
  confirm(
    malId: number,
    provider: Provider,
    id: number
  ): Promise<Extract<Resolution, { ok: true }>>
  /** The confirmed kind of `id`, or a `SkippedTaskError`. */
  require(malId: number, provider: Provider, id: number): Promise<OwnerKind>
}
