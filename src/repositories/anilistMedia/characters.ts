import { sql } from 'drizzle-orm'
import { db } from '../../libs/db.js'
import { chunk } from '../../utils/chunk.js'
import { unique } from '../../utils/deduplicate.js'

/**
 * Escrituras de la tabla `character` del pase de AniList. Nunca toca
 * `character.anilist_id`: el id real de AniList vive en `character_external`.
 */

export interface CharacterAttributes {
  characterId: number
  name: string
  nativeName: string | null
  description: string | null
  gender: string | null
  /** ISO timestamp at UTC midnight; null unless AniList knows the full date. */
  birthDate: string | null
  bloodType: string | null
  age: string | null
  favourites: number | null
}

/** Personajes solo-AniList (id 1e9 + id de AniList): se crean si faltan. */
export const insertAnilistOnlyCharacters = async (
  rows: CharacterAttributes[]
): Promise<void> => {
  for (const batch of chunk(
    unique(rows, (c) => `${c.characterId}`),
    1_000
  )) {
    await db.execute(sql`
      INSERT INTO character (
        mal_id, name, name_kanji, about, gender, blood_type, age, favorites,
        date_of_birth
      )
      SELECT v.id, v.name, v.native_name, v.description, v.gender, v.blood_type,
             v.age, v.favourites,
             v.birth_date::timestamptz
      FROM (VALUES ${sql.join(
        batch.map(
          (c) =>
            sql`(${c.characterId}::int, ${c.name}::text, ${c.nativeName}::text, ${c.description}::text, ${c.gender}::text, ${c.bloodType}::text, ${c.age}::text, ${c.favourites}::int, ${c.birthDate}::text)`
        ),
        sql`, `
      )}) AS v(id, name, native_name, description, gender, blood_type, age,
                favourites, birth_date)
      ON CONFLICT (mal_id) DO UPDATE SET
        name = COALESCE(NULLIF(EXCLUDED.name, ''), character.name),
        name_kanji = COALESCE(EXCLUDED.name_kanji, character.name_kanji),
        about = COALESCE(EXCLUDED.about, character.about)
    `)
  }
}

/**
 * Atributos de AniList del personaje. Género, grupo sanguíneo, edad y fecha
 * solo rellenan: un emparejamiento errado no puede pisar lo guardado. A cambio,
 * una corrección posterior de AniList ya no llega sola. Los favoritos sí se
 * actualizan.
 */
export const fillCharacterAttributes = async (
  rows: CharacterAttributes[]
): Promise<void> => {
  for (const batch of chunk(
    unique(rows, (c) => `${c.characterId}`),
    1_000
  )) {
    await db.execute(sql`
      UPDATE character c SET
        gender = COALESCE(c.gender, v.gender),
        blood_type = COALESCE(c.blood_type, v.blood_type),
        age = COALESCE(c.age, v.age),
        favorites = COALESCE(v.favorites, c.favorites),
        date_of_birth = COALESCE(c.date_of_birth, v.birth_date::timestamptz)
      FROM (VALUES ${sql.join(
        batch.map(
          (c) =>
            sql`(${c.characterId}::int, ${c.gender}::text, ${c.birthDate}::text, ${c.bloodType}::text, ${c.age}::text, ${c.favourites}::int)`
        ),
        sql`, `
      )}) AS v(character_id, gender, birth_date, blood_type, age, favorites)
      WHERE c.mal_id = v.character_id
    `)
  }
}
