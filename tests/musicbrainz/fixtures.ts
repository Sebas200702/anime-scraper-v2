import type { MbArtist, MbRecording } from '../../src/libs/musicbrainz/api.js'

/** Invented answers in the shape of the web service. */
export const artist = (
  id: string,
  extra: Partial<MbArtist> = {}
): MbArtist => ({
  id,
  name: 'Mina Sato',
  'sort-name': 'Sato, Mina',
  type: 'Person',
  ...extra,
})

export const recording = (arid: string, title: string): MbRecording => ({
  id: `rec-${arid}`,
  title,
  'artist-credit': [{ artist: { id: arid } }],
})

/** A client answering the artist and recording searches. */
export const fakeBrainz = (artists: MbArtist[], recordings: MbRecording[]) => {
  const asked: string[] = []
  return {
    asked,
    async get<T>(url: string): Promise<T> {
      asked.push(url)
      return (
        url.includes('/ws/2/artist?')
          ? { count: artists.length, artists }
          : { count: recordings.length, recordings }
      ) as T
    },
  }
}
