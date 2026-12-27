/** Types of the duplicate artist merge (`libs/artist-merge`). */

export interface ArtistRow {
  id: number
  name: string
  malId: number | null
  songs: number
  anime: number[]
  /** `artist_external_ids.mal_person_id`. */
  themesPersonId: number | null
  /** Native names of this row's exact ids. */
  natives: string[]
  /** Other names a source gives this row's exact ids. */
  aliases: string[]
}

export interface ThemesEntry {
  id: number
  names: string[]
  malIds: number[]
  anime: number[]
  memberIds: number[]
}

/** Enough to check that a row is still the same one, on any database. */
export interface Ident {
  id: number
  name: string
  malId: number | null
}

export type GroupSource = 'evidence' | 'name_only'

export interface MergeGroup {
  keep: Ident
  drop: (Ident & { evidence: string })[]
  source: GroupSource
}

export interface Collab {
  row: Ident
  parts: Ident[]
}

export interface Plan {
  merges: MergeGroup[]
  collabs: Collab[]
  members: { group: Ident; member: Ident; source: string }[]
  /** Listed memberships that are one person and a stage name. */
  unlinks: { group: Ident; member: Ident }[]
  doubts: { row: Ident; keep: Ident; reason: string }[]
}

export interface Op {
  table: string
  kind: 'update' | 'delete' | 'insert'
  /** Identifies the row as the change left it. */
  key: Record<string, unknown>
  /** The changed columns before (update) or the whole row (delete). */
  before?: Record<string, unknown>
  /** The changed columns as written (update) or the inserted row. */
  after?: Record<string, unknown>
}

export interface UndoEntry {
  kind: 'merge' | 'collab' | 'member' | 'unlink' | 'sweep'
  keep: Ident
  drop: Ident[]
  ops: Op[]
}
