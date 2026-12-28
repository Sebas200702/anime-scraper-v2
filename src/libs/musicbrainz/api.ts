/** The parts of MusicBrainz data that are read (core data only). */

export interface MbAlias {
  name: string
  type?: string | null
}

export interface MbRelation {
  type: string
  direction?: string
  ended?: boolean
  url?: { resource: string }
  artist?: { id: string; name: string }
}

export interface MbArtist {
  id: string
  name: string
  'sort-name'?: string
  type?: string | null
  country?: string | null
  'life-span'?: { begin?: string | null; end?: string | null }
  aliases?: MbAlias[] | null
  relations?: MbRelation[]
}

export interface MbRecording {
  id: string
  title: string
  'artist-credit'?: { artist?: { id: string } }[]
}

/** Where MusicBrainz is read from: an index of its published dumps. */
export interface Source {
  /** Artists with a name, sort name or alias that may be this one. */
  namesakes(name: string): Promise<MbArtist[]>
  /** Recordings of those artists with a title that may be one of these. */
  recordings(ids: string[], titles: string[]): Promise<MbRecording[]>
  artist(id: string): Promise<MbArtist>
}
