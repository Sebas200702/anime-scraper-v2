import { db } from '../libs/db.js'
import { magazineOnlyIds } from '../libs/magazines.js'
import { anime, animeTitleSynonym } from '../schemas/anime.js'
import { demographic, genre, theme } from '../schemas/animeTaxonomy.js'
import { character, characterNickname } from '../schemas/character.js'
import { producer, producerTitle } from '../schemas/producer.js'
import { staff, staffAlternativeName } from '../schemas/staff.js'
import { batchUpsert } from '../shared/batchUpsert.js'
import type {
  AnimeProcessorResult,
  CharacterProcessorResult,
  NewAnime,
  NewAnimeTitleSynonym,
  NewCharacter,
  NewCharacterNickname,
  NewDemographic,
  NewGenre,
  NewMedia,
  NewProducer,
  NewProducerTitle,
  NewStaff,
  NewStaffAlternativeName,
  NewTheme,
  ProducerProcessorResult,
  StaffProcessorResult,
} from '../types/index.js'
import { nativeNameOrNull } from '../utils/characterName.js'
import { unique } from '../utils/deduplicate.js'
import { normalizeText } from '../utils/normalize.js'
import { mediaRepository } from './media.js'

export const jikanRepository = {
  async saveAnime(animeResults: AnimeProcessorResult[]) {
    const animes: NewAnime[] = []
    const genres: NewGenre[] = []
    const demographics: NewDemographic[] = []
    const themes: NewTheme[] = []
    const titleSynonyms: NewAnimeTitleSynonym[] = []
    const animeMedia: NewMedia[] = []

    for (const result of animeResults) {
      if (result.anime) animes.push(result.anime)
      if (result.genres?.length) genres.push(...result.genres)
      if (result.demographics?.length) demographics.push(...result.demographics)
      if (result.themes?.length) themes.push(...result.themes)
      if (result.titleSynonyms?.length)
        titleSynonyms.push(...result.titleSynonyms)
      if (result.animeMedias?.length) animeMedia.push(...result.animeMedias)
    }

    const uniqueAnimes = unique(animes, (a) => a.malId)
    const uniqueGenres = unique(genres, (g) => g.malId)
    const uniqueDemographics = unique(demographics, (d) => d.malId)
    const uniqueThemes = unique(themes, (t) => t.malId)
    const uniqueTitleSynonyms = unique(
      titleSynonyms,
      (s) => `${s.animeId}:${normalizeText(s.title)}`
    )
    const uniqueAnimeMedia = unique(
      animeMedia,
      (m) => `${m.entityId}:${m.mediaType}:${m.size}:${m.src}`
    )

    console.log(
      `Animes received: ${animeResults.length}, unique: ${uniqueAnimes.length}`
    )

    // Parent first (FK target), then children in parallel
    await batchUpsert(anime, uniqueAnimes, 15, 'anime')
    await Promise.all([
      batchUpsert(genre, uniqueGenres, 3, 'genres'),
      batchUpsert(demographic, uniqueDemographics, 3, 'demographics'),
      batchUpsert(theme, uniqueThemes, 3, 'themes'),
      batchUpsert(animeTitleSynonym, uniqueTitleSynonyms, 3, 'title-synonyms'),
      mediaRepository.saveMedia(uniqueAnimeMedia, 'jikan'),
    ])

    return uniqueAnimes.length
  },

  async saveCharacter(characterResults: CharacterProcessorResult[]) {
    const characters: NewCharacter[] = []
    const nicknames: NewCharacterNickname[] = []
    const characterMedia: NewMedia[] = []

    for (const result of characterResults) {
      // S4: name_kanji solo recibe un nombre nativo (no-ASCII).
      if (result.character)
        characters.push({
          ...result.character,
          nameKanji: nativeNameOrNull(result.character.nameKanji),
        })
      if (result.nicknames?.length) nicknames.push(...result.nicknames)
      if (result.characterMedia?.length)
        characterMedia.push(...result.characterMedia)
    }

    const uniqueCharacters = unique(characters, (c) => c.malId)
    const uniqueNicknames = unique(
      nicknames,
      (n) => `${n.characterId}:${normalizeText(n.nickname)}`
    )
    const uniqueMedia = unique(
      characterMedia,
      (m) => `${m.entityId}:${m.mediaType}:${m.size}:${m.src}`
    )

    await batchUpsert(character, uniqueCharacters, 5, 'characters')
    await Promise.all([
      batchUpsert(characterNickname, uniqueNicknames, 3, 'nicknames'),
      mediaRepository.saveMedia(uniqueMedia, 'jikan'),
    ])

    return uniqueCharacters.length
  },

  async saveStaff(staffResults: StaffProcessorResult[]) {
    const staffs: NewStaff[] = []
    const alternativeNames: NewStaffAlternativeName[] = []
    const staffMedia: NewMedia[] = []

    for (const result of staffResults) {
      if (result.staff) staffs.push(result.staff)
      if (result.alternativeNames?.length)
        alternativeNames.push(...result.alternativeNames)
      if (result.staffMedia?.length) staffMedia.push(...result.staffMedia)
    }

    const uniqueStaffs = unique(staffs, (s) => s.malId)
    const uniqueAltNames = unique(
      alternativeNames,
      (a) => `${a.staffId}:${normalizeText(a.name)}`
    )
    const uniqueMedia = unique(
      staffMedia,
      (m) => `${m.entityId}:${m.mediaType}:${m.src}`
    )

    // `update: true`: la ficha de Jikan enriquece filas creadas antes por otras
    // fuentes (MAL solo traía `mal_id`); `COALESCE` no degrada lo existente.
    await batchUpsert(staff, uniqueStaffs, 6, 'staff', undefined, {
      update: true,
    })
    await Promise.all([
      batchUpsert(staffAlternativeName, uniqueAltNames, 3, 'staff-alt-names'),
      mediaRepository.saveMedia(uniqueMedia, 'jikan'),
    ])

    return uniqueStaffs.length
  },

  async saveProducer(input: ProducerProcessorResult[]) {
    const magazines = await magazineOnlyIds(
      db,
      input.flatMap((r) => (r.producer ? [r.producer.malId] : []))
    )
    const producersResult = input.filter(
      (r) => !r.producer || !magazines.has(r.producer.malId)
    )
    const producers: NewProducer[] = []
    const producerTitles: NewProducerTitle[] = []
    const producerMedia: NewMedia[] = []

    for (const result of producersResult) {
      if (result.producer) producers.push(result.producer)
      if (result.titles?.length) producerTitles.push(...result.titles)
      if (result.producerMedia?.length)
        producerMedia.push(...result.producerMedia)
    }

    const uniqueProducers = unique(producers, (p) => p.malId)
    const uniqueTitles = unique(
      producerTitles,
      (t) => `${t.producerId}:${normalizeText(t.title)}`
    )
    // El logo del productor/estudio viene SOLO de la página de Jikan
    // (`/producers`). Antes se descartaba: la fila `producer` la creaba `mal`
    // con solo `mal_id` y este upsert no actualizaba (DO NOTHING).
    const uniqueMedia = unique(
      producerMedia,
      (m) => `${m.entityId}:${m.mediaType}:${m.src}`
    )

    await batchUpsert(producer, uniqueProducers, 5, 'producers', undefined, {
      update: true,
    })
    await batchUpsert(producerTitle, uniqueTitles, 4, 'producer-titles')
    if (uniqueMedia.length > 0) {
      await mediaRepository.saveMedia(uniqueMedia, 'jikan')
    }

    return uniqueProducers.length
  },
}
