import type {
  AniMangaImages,
  AniMediaStaff,
  AniStaffNode,
  AniVoiceActor,
  GraphqlPayload,
} from './types.js'

type Json = Record<string, unknown>

const obj = (value: unknown): Json | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : null

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) ? value : null

const namesOf = (name: Json | null): string[] => {
  if (!name) return []
  const all = [str(name.full), str(name.native)]
  for (const alt of list(name.alternative)) all.push(str(alt))
  return [...new Set(all.filter((n): n is string => n !== null))]
}

const staffNode = (node: Json | null): AniStaffNode | null => {
  const id = num(node?.id)
  if (!node || id === null) return null
  return {
    id,
    names: namesOf(obj(node.name)),
    image: str(obj(node.image)?.large),
  }
}

const dataOf = (payload: GraphqlPayload): Json | null => obj(payload.data)

/** `Page.characters`: AniList character id -> `image.large` (nulls dropped). */
export const parseCharacterImages = (
  payload: GraphqlPayload
): Map<number, string> => {
  const out = new Map<number, string>()
  const characters = list(obj(obj(dataOf(payload)?.Page))?.characters)
  for (const raw of characters) {
    const character = obj(raw)
    const id = num(character?.id)
    const image = str(obj(character?.image)?.large)
    if (id !== null && image) out.set(id, image)
  }
  return out
}

/** Aliased `cN: Character(id:N)` results -> voice actors per character. */
export const parseVoiceActors = (
  payload: GraphqlPayload
): Map<number, AniVoiceActor[]> => {
  const out = new Map<number, AniVoiceActor[]>()
  for (const [alias, raw] of Object.entries(dataOf(payload) ?? {})) {
    const character = obj(raw)
    const characterId = num(character?.id) ?? Number(alias.replace(/^c/, ''))
    if (!character || !Number.isInteger(characterId)) continue

    const seen = new Map<string, AniVoiceActor>()
    for (const edge of list(obj(character.media)?.edges)) {
      for (const role of list(obj(edge)?.voiceActorRoles)) {
        const actor = obj(obj(role)?.voiceActor)
        const node = staffNode(actor)
        if (!node) continue
        const language = str(actor?.languageV2)
        const key = `${node.id}|${language}`
        const previous = seen.get(key)
        const names = [...new Set([...(previous?.names ?? []), ...node.names])]
        seen.set(key, { ...node, names, language })
      }
    }
    out.set(characterId, [...seen.values()])
  }
  return out
}

/** `Media.staff` page -> staff nodes plus the pagination flag. */
export const parseMediaStaff = (
  payload: GraphqlPayload
): AniMediaStaff | null => {
  const media = obj(dataOf(payload)?.Media)
  const mediaId = num(media?.id)
  if (!media || mediaId === null) return null

  const staff = obj(media.staff)
  const nodes: AniStaffNode[] = []
  for (const edge of list(staff?.edges)) {
    const node = staffNode(obj(obj(edge)?.node))
    if (node) nodes.push(node)
  }
  return {
    mediaId,
    nodes,
    hasNextPage: obj(staff?.pageInfo)?.hasNextPage === true,
  }
}

/** `Page.media` (manga): cover prefers `extraLarge`, falls back to `large`. */
export const parseMangaImages = (
  payload: GraphqlPayload
): Map<number, AniMangaImages> => {
  const out = new Map<number, AniMangaImages>()
  for (const raw of list(obj(obj(dataOf(payload)?.Page))?.media)) {
    const media = obj(raw)
    const id = num(media?.id)
    if (!media || id === null) continue
    const cover = obj(media.coverImage)
    out.set(id, {
      cover: str(cover?.extraLarge) ?? str(cover?.large),
      banner: str(media.bannerImage),
    })
  }
  return out
}
