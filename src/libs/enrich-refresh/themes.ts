/** The AnimeThemes artist pages, downloaded at most once per run. */
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ThemesArtist } from '../entity-facts/animethemes.js'
import { downloadArtists } from '../images/artists/animethemes.js'

export const createThemesPages = () => {
  let dir: Promise<string> | undefined
  const download = async () => {
    const path = await mkdtemp(join(tmpdir(), 'animethemes-'))
    await downloadArtists(path, { fetch, sleep: (ms) => Bun.sleep(ms) })
    return path
  }
  const pages = () => {
    dir ??= download().catch((error) => {
      dir = undefined
      throw error
    })
    return dir
  }
  return {
    pages,
    /** The raw records, as `enrich:entity-facts` reads them. */
    async artists(): Promise<ThemesArtist[]> {
      const path = await pages()
      const out: ThemesArtist[] = []
      for (const file of (await readdir(path)).sort()) {
        if (!file.endsWith('.json')) continue
        const page = JSON.parse(await readFile(join(path, file), 'utf8'))
        out.push(...page.data.artistPagination.data)
      }
      return out
    },
    async remove() {
      if (dir) await rm(await dir, { recursive: true, force: true })
    },
  }
}
