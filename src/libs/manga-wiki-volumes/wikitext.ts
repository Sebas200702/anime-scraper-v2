/** Just enough wikitext to read a template and its parameters. */

/** Every `{{name ...}}` whose opening matches, nested braces included. */
export const templates = (text: string, opening: RegExp): string[] => {
  const found: string[] = []
  for (const match of text.matchAll(opening)) {
    let depth = 0
    let end = match.index
    for (; end < text.length; end++) {
      if (text.startsWith('{{', end)) {
        depth++
        end++
      } else if (text.startsWith('}}', end)) {
        depth--
        end++
        if (depth === 0) break
      }
    }
    if (depth === 0) found.push(text.slice(match.index, end + 1))
  }
  return found
}

/** Splits on the `|` that are not inside a link or another template. */
const split = (body: string): string[] => {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < body.length; i++) {
    const pair = body.slice(i, i + 2)
    if (pair === '{{' || pair === '[[') {
      depth++
      i++
    } else if (pair === '}}' || pair === ']]') {
      depth--
      i++
    } else if (body[i] === '|' && depth === 0) {
      parts.push(body.slice(start, i))
      start = i + 1
    }
  }
  return [...parts, body.slice(start)]
}

/** Parameters by name; the unnamed ones by position, from `1`. */
export const parameters = (template: string): Map<string, string> => {
  const named = new Map<string, string>()
  let position = 0
  for (const part of split(template.slice(2, -2)).slice(1)) {
    const match = part.match(/^\s*([\w ]+?)\s*=([\s\S]*)$/)
    if (match?.[1]) named.set(match[1], match[2]?.trim() ?? '')
    else named.set(String(++position), part.trim())
  }
  return named
}

/** Without comments, references and `nowiki` tags. */
export const plain = (text: string): string =>
  text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/gi, '')
    .replace(/<\/?nowiki\s*\/?>/gi, '')
