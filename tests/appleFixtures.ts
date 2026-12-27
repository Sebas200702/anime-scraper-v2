/** One track of an Apple lookup answer. */
export const track = (id: number) => ({
  wrapperType: 'track',
  trackId: id,
  trackName: `Song ${id}`,
  artistName: 'Artist',
  collectionName: `Album ${id}`,
  trackTimeMillis: 90_400,
  releaseDate: '2020-05-01T12:00:00Z',
  artworkUrl100: `https://is1.mzstatic.com/${id}/100x100bb.jpg`,
  trackViewUrl: `https://music.apple.com/jp/album/x/1?i=${id}`,
})
