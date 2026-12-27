/** Shared by the scripts of this folder. */
export const DIR = '.cache/musicbrainz'
export const INDEX_DIR = `${DIR}/index`

export const option = (flag: string): string | undefined => {
  const at = process.argv.indexOf(flag)
  return at > 0 ? process.argv[at + 1] : undefined
}
