import { malTaxonomyKind } from '../../shared/malTaxonomy.js'

export type MalTaxonomyKind = 'genre' | 'theme' | 'demographic'

/**
 * Nombres que `03-taxonomy.sql` mueve fuera de `genre`. La API v2 de MAL mezcla
 * géneros, temas y demográficas en `genres` y el mapa por id
 * (`shared/malTaxonomy.ts`) solo cubre los ids que se leyeron de la ficha: un
 * id ausente (p. ej. `Kids`, 15) caía como género y volvía a crear el drift.
 * `Boys Love` / `Girls Love` siguen siendo géneros.
 */
export const MAL_DEMOGRAPHIC_NAMES: ReadonlySet<string> = new Set([
  'josei',
  'kids',
  'seinen',
  'shoujo',
  'shounen',
])

export const MAL_THEME_NAMES: ReadonlySet<string> = new Set([
  'adult cast',
  'anthropomorphic',
  'cars',
  'cgdct',
  'childcare',
  'combat sports',
  'crossdressing',
  'delinquents',
  'detective',
  'educational',
  'gag humor',
  'gore',
  'harem',
  'high stakes game',
  'historical',
  'idols (female)',
  'idols (male)',
  'isekai',
  'iyashikei',
  'love polygon',
  'love status quo',
  'magical sex shift',
  'mahou shoujo',
  'martial arts',
  'mecha',
  'medical',
  'military',
  'music',
  'mythology',
  'organized crime',
  'otaku culture',
  'parody',
  'performing arts',
  'pets',
  'police',
  'psychological',
  'racing',
  'reincarnation',
  'reverse harem',
  'romantic subtext',
  'samurai',
  'school',
  'showbiz',
  'space',
  'strategy game',
  'super power',
  'survival',
  'team sports',
  'time travel',
  'urban fantasy',
  'vampire',
  'video game',
  'villainess',
  'visual arts',
  'workplace',
])

/**
 * Tabla correcta para una entrada de `genres` de MAL. El id manda cuando el
 * mapa lo conoce; si no, se clasifica por nombre; por defecto, género.
 */
export const classifyMalGenre = (
  id: number,
  name?: string
): MalTaxonomyKind => {
  const byId = malTaxonomyKind(id)
  if (byId !== 'genre') return byId
  const key = name?.trim().toLowerCase()
  if (!key) return 'genre'
  if (MAL_DEMOGRAPHIC_NAMES.has(key)) return 'demographic'
  if (MAL_THEME_NAMES.has(key)) return 'theme'
  return 'genre'
}
