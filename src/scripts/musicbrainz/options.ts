/** Shared by the scripts of this folder. */
import { createReadStream } from 'node:fs'
import { splitLines } from '../../libs/musicbrainz/dump/lines.js'
export const DIR = '.cache/musicbrainz'
export const INDEX_DIR = `${DIR}/index`

export const option = (flag: string): string | undefined => {
  const at = process.argv.indexOf(flag)
  return at > 0 ? process.argv[at + 1] : undefined
}

export const readRows = async <T>(path: string): Promise<T[]> => {
  const rows: T[] = []
  for await (const line of splitLines(createReadStream(path, 'utf8')))
    if (line) rows.push(JSON.parse(line) as T)
  return rows
}

export const log = (text: string) =>
  console.log(`${new Date().toISOString().slice(0, 19)} ${text}`)
