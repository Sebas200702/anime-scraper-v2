import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

export const ANIDB_CACHE_DIR = '.cache/anidb'

const GZIP_MAGIC = [0x1f, 0x8b]

export const isGzip = (bytes: Uint8Array): boolean =>
  bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1]

/** Response body → XML text, gunzipping when the bytes are still gzip. */
export const bytesToXml = (bytes: Uint8Array): string =>
  isGzip(bytes)
    ? gunzipSync(bytes).toString('utf8')
    : Buffer.from(bytes).toString('utf8')

export const createAnidbCache = (dir = ANIDB_CACHE_DIR) => {
  const pathFor = (aid: number) => join(dir, `${aid}.xml.gz`)
  return {
    has: (aid: number) => existsSync(pathFor(aid)),
    async read(aid: number): Promise<string | undefined> {
      if (!existsSync(pathFor(aid))) return undefined
      return bytesToXml(await readFile(pathFor(aid)))
    },
    /** Stores the raw response as gzip (re-compressing if it was decoded). */
    async write(aid: number, bytes: Uint8Array): Promise<void> {
      await mkdir(dir, { recursive: true })
      await writeFile(
        pathFor(aid),
        isGzip(bytes) ? bytes : gzipSync(Buffer.from(bytes))
      )
    },
  }
}

export type AnidbCache = ReturnType<typeof createAnidbCache>
