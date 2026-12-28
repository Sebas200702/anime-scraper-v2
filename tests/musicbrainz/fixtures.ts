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

/** A source holding these artists and recordings. */
export const fakeBrainz = (artists: MbArtist[], recordings: MbRecording[]) => {
  const asked: string[] = []
  return {
    asked,
    async namesakes(name: string) {
      asked.push(name)
      return artists
    },
    async recordings(ids: string[]) {
      asked.push(ids.join())
      return recordings
    },
  }
}
