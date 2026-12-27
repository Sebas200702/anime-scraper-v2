/** The cached AnimeThemes artist pages as evidence. */
import { readFile, readdir } from 'node:fs/promises'
import type { ThemesEntry } from '../../types/artistMerge.js'

interface Node {
  externalId: number | null
  site: string
}
interface Song {
  song?: {
    animethemes?: { anime: { resources: { edges: { node: Node }[] } } }[]
  }
}
export interface ThemesPage {
  id: number
  name: { main: string; native: string | null }
  synonyms: { text?: string | null }[]
  resources: { edges: { node: Node }[] }
  members: { edges: { node: { id: number } }[] }
  performances?: Song[] | null
  memberPerformances?: Song[] | null
}

export const readThemesPages = async (dir: string): Promise<ThemesPage[]> => {
  const out: ThemesPage[] = []
  for (const file of (await readdir(dir)).sort()) {
    if (!file.endsWith('.json')) continue
    const page = JSON.parse(await readFile(`${dir}/${file}`, 'utf8'))
    out.push(...page.data.artistPagination.data)
  }
  return out
}

const malIds = (edges: { node: Node }[]) =>
  edges.flatMap(({ node }) =>
    node.site === 'MAL' && node.externalId ? [node.externalId] : []
  )

export const themesEntry = (a: ThemesPage): ThemesEntry => ({
  id: a.id,
  names: [a.name.main, a.name.native, ...a.synonyms.map((s) => s.text)].filter(
    (n): n is string => Boolean(n)
  ),
  malIds: malIds(a.resources.edges),
  anime: [...(a.performances ?? []), ...(a.memberPerformances ?? [])].flatMap(
    (p) =>
      (p.song?.animethemes ?? []).flatMap((t) =>
        malIds(t.anime.resources.edges)
      )
  ),
  memberIds: a.members.edges.map((e) => e.node.id),
})
