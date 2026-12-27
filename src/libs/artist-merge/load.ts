/** The visible artists with their evidence. */
import { sql } from 'drizzle-orm'
import type { ArtistRow, ThemesEntry } from '../../types/artistMerge.js'
import type { SparqlClient } from '../images/wikidata/client.js'
import { chunk } from '../images/wikidata/sparql.js'
import type { Tx } from './ops.js'
import type { ThemesPage } from './themes.js'

export interface Names {
  natives: string[]
  aliases: string[]
}

export const loadRows = async (
  tx: Tx,
  extra: Map<number, Names>,
  ids?: number[]
): Promise<ArtistRow[]> => {
  const only = ids
    ? sql`AND a.id IN (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `
      )})`
    : sql``
  const { rows } = await tx.execute(sql`
    SELECT a.id, a.name, a.mal_id AS "malId", e.mal_person_id AS "themesPersonId",
      (SELECT count(*)::int FROM music_artist m WHERE m.artist_id = a.id) AS songs,
      ARRAY(SELECT DISTINCT am.anime_id FROM music_artist m
        JOIN anime_music am ON am.music_id = m.music_id
        WHERE m.artist_id = a.id) AS anime,
      array_remove(ARRAY[a.name_native, s.name_native], NULL) AS natives,
      ARRAY(SELECT value FROM artist_fact f
          WHERE f.artist_id = a.id AND f.kind = 'alias'
        UNION SELECT value FROM staff_fact f
          WHERE f.staff_id = a.mal_id AND f.kind = 'alias') AS aliases
    FROM artist a
    LEFT JOIN staff s ON s.mal_id = a.mal_id
    LEFT JOIN artist_external_ids e ON e.artist_id = a.id
    WHERE a.merged_into IS NULL ${only}`)
  return (rows as ArtistRow[]).map((r) => {
    const more = r.malId ? extra.get(r.malId) : undefined
    return {
      ...r,
      natives: [...r.natives, ...(more?.natives ?? [])],
      aliases: [...r.aliases, ...(more?.aliases ?? [])],
    }
  })
}

const add = (
  map: Map<number, Names>,
  id: number,
  key: keyof Names,
  v: string
) => {
  const names = map.get(id) ?? { natives: [], aliases: [] }
  map.set(id, names)
  names[key].push(v)
}

/** Other names of exact MAL person ids: AnimeThemes and Wikidata. */
export const loadNames = async (
  tx: Tx,
  pages: ThemesPage[],
  entries: ThemesEntry[],
  client: Pick<SparqlClient, 'query'>
): Promise<Map<number, Names>> => {
  const out = new Map<number, Names>()
  pages.forEach((page, i) => {
    for (const id of entries[i]!.malIds) {
      if (page.name.native) add(out, id, 'natives', page.name.native)
      for (const s of page.synonyms) if (s.text) add(out, id, 'aliases', s.text)
    }
  })
  const { rows } = await tx.execute(
    sql`SELECT DISTINCT mal_id FROM artist WHERE mal_id IS NOT NULL ORDER BY 1`
  )
  const ids = rows.map((r) => Number((r as { mal_id: number }).mal_id))
  for (const part of chunk(ids, 200)) {
    const values = part.map((id) => `"${id}"`).join(' ')
    const json = await client.query(`SELECT ?id ?prop ?value WHERE {
  VALUES ?id { ${values} }
  ?item wdt:P4084 ?id .
  { ?item rdfs:label ?value FILTER(LANG(?value) = "ja") BIND("native" AS ?prop) }
  UNION { ?item wdt:P1814 ?value BIND("alias" AS ?prop) }
  UNION { ?item wdt:P742 ?value BIND("alias" AS ?prop) }
  UNION { ?item skos:altLabel ?value FILTER(LANG(?value) IN ("ja", "en")) BIND("alias" AS ?prop) }
}`)
    for (const row of json.results?.bindings ?? []) {
      const value = row.value?.value
      if (value)
        add(
          out,
          Number(row.id?.value),
          row.prop?.value === 'native' ? 'natives' : 'aliases',
          value
        )
    }
  }
  return out
}
