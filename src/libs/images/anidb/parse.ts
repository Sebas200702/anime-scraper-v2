export interface AnidbCharacter {
  id: number
  name: string
  picture: string | undefined
  type: string
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

const decode = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith('#x'))
      return String.fromCodePoint(Number.parseInt(body.slice(2), 16))
    if (body.startsWith('#')) return String.fromCodePoint(Number(body.slice(1)))
    return ENTITIES[body.toLowerCase()] ?? whole
  })

const tag = (block: string, name: string): string | undefined => {
  const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(
    block
  )
  const value = match ? decode(match[1]!.trim()) : ''
  return value || undefined
}

/** `<characters><character id type><name><picture>` of an AniDB anime XML. */
export const parseAnidbCharacters = (xml: string): AnidbCharacter[] => {
  const section = /<characters\b[^>]*>([\s\S]*?)<\/characters>/.exec(xml)
  if (!section) return []
  const result: AnidbCharacter[] = []
  for (const block of section[1]!.match(/<character\b[\s\S]*?<\/character>/g) ??
    []) {
    const head = /<character\b([^>]*)>/.exec(block)![1]!
    const id = Number(/\bid="(\d+)"/.exec(head)?.[1])
    const name = tag(block, 'name')
    if (!id || !name) continue
    result.push({
      id,
      name,
      picture: tag(block, 'picture'),
      type: /\btype="([^"]*)"/.exec(head)?.[1] ?? '',
    })
  }
  return result
}
