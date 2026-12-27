/**
 * Rewrites foreign HTML as well-formed, shallow markup before any parser sees
 * it: one linear pass, a depth limit and a tag budget, which is what bounds
 * the time. What is not a tag it recognises stays text.
 */
const MAX_DEPTH = 200
const MAX_TAGS = 30_000

const VOID =
  /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/
/** Their content is no text of the article. */
const RAW = /^(script|style|textarea|noscript|template)$/

const NAME = /<(\/?)([a-zA-Z][\w:-]*)/y
const ATTRIBUTE =
  /([^\s"'=<>/`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g

/** The `>` that ends a tag, past quoted values; -1 when there is none. */
const endOf = (html: string, from: number): number => {
  let afterEquals = false
  for (let i = from; i < html.length; i++) {
    const char = html[i]!
    if (char === '>') return i
    if (afterEquals && (char === '"' || char === "'")) {
      i = html.indexOf(char, i + 1)
      if (i < 0) return -1
      afterEquals = false
    } else if (char === '=') afterEquals = true
    else if (!/\s/.test(char)) afterEquals = false
  }
  return -1
}

const attributesOf = (raw: string): string =>
  [...raw.matchAll(ATTRIBUTE)]
    .map(([, key, double, single, bare]) => {
      const value = double ?? single ?? bare ?? ''
      return ` ${key}="${value.replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`
    })
    .join('')

export const safeMarkup = (html: string): string => {
  const out: string[] = []
  const open: string[] = []
  const counts = new Map<string, number>()
  let tags = 0
  let at = 0
  const pop = () => {
    const name = open.pop()!
    counts.set(name, counts.get(name)! - 1)
    out.push(`</${name}>`)
    return name
  }
  while (at < html.length) {
    const start = html.indexOf('<', at)
    if (start < 0) break
    out.push(html.slice(at, start))
    if (html.startsWith('<!', start) || html.startsWith('<?', start)) {
      const isComment = html.startsWith('<!--', start)
      const end = html.indexOf(isComment ? '-->' : '>', start + 2)
      if (end < 0) return out.join('')
      at = end + (isComment ? 3 : 1)
      continue
    }
    NAME.lastIndex = start
    const tag = NAME.exec(html)
    if (!tag) {
      out.push('&lt;')
      at = start + 1
      continue
    }
    const end = endOf(html, NAME.lastIndex)
    if (end < 0) return out.join('')
    at = end + 1
    const [, closing] = tag
    const name = tag[2]!.toLowerCase()
    if (++tags > MAX_TAGS) out.push(' ')
    else if (closing) {
      if (counts.get(name)) while (pop() !== name);
      else out.push(' ')
    } else if (RAW.test(name)) {
      // The `>` is looked for once: a pattern with it rescans the rest
      // from every `</script` that lacks one.
      const close = new RegExp(`</${name}(?![\\w:-])`, 'gi')
      close.lastIndex = at
      const gt = close.exec(html) ? html.indexOf('>', close.lastIndex) : -1
      at = gt < 0 ? html.length : gt + 1
    } else {
      const raw = html.slice(NAME.lastIndex, end)
      const isEmpty = VOID.test(name) || raw.endsWith('/')
      if (name === 'p' && open.at(-1) === 'p') pop()
      if (!isEmpty && open.length >= MAX_DEPTH) out.push(' ')
      else {
        out.push(`<${name}${attributesOf(raw)}>`)
        if (!isEmpty) {
          open.push(name)
          counts.set(name, (counts.get(name) ?? 0) + 1)
        } else if (!VOID.test(name)) out.push(`</${name}>`)
      }
    }
  }
  out.push(html.slice(at))
  return out.join('')
}
