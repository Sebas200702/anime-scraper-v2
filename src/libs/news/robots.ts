/** Lector mínimo de robots.txt (RFC 9309): gana la regla más larga. */

export const NEWS_AGENT = 'AnimeNewsReader'
export const NEWS_USER_AGENT = `${NEWS_AGENT}/1.0 (RSS feed reader)`

interface Group {
  agents: string[]
  rules: { allow: boolean; path: string }[]
  delay?: number
}

const groupsOf = (body: string): Group[] => {
  const groups: Group[] = []
  let current: Group | undefined
  let takingAgents = false
  for (const line of body.split(/\r?\n/)) {
    const match = /^\s*([\w-]+)\s*:\s*([^#]*)/.exec(line)
    if (!match) continue
    const key = match[1]!.toLowerCase()
    const value = match[2]!.trim()
    if (key === 'user-agent') {
      if (!takingAgents || !current) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      takingAgents = true
      continue
    }
    takingAgents = false
    if (!current) continue
    if ((key === 'allow' || key === 'disallow') && value)
      current.rules.push({ allow: key === 'allow', path: value })
    if (key === 'crawl-delay' && Number(value) > 0)
      current.delay = Number(value)
  }
  return groups
}

const mine = (body: string): Group[] => {
  const groups = groupsOf(body)
  const own = groups.filter((g) => g.agents.includes(NEWS_AGENT.toLowerCase()))
  return own.length ? own : groups.filter((g) => g.agents.includes('*'))
}

/** Comodines sin expresión regular: sin retroceso, lineal. */
const matches = (pattern: string, path: string): boolean => {
  const anchored = pattern.endsWith('$')
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*')
  const last = parts.length - 1
  if (!path.startsWith(parts[0]!)) return false
  let at = parts[0]!.length
  for (let i = 1; i <= last; i++) {
    const part = parts[i]!
    if (anchored && i === last)
      return path.length - part.length >= at && path.endsWith(part)
    const found = path.indexOf(part, at)
    if (found < 0) return false
    at = found + part.length
  }
  return !anchored || at === path.length
}

export const robotsAllows = (body: string, url: string): boolean => {
  const { pathname, search } = new URL(url)
  const hits = mine(body)
    .flatMap((g) => g.rules)
    .filter((r) => matches(r.path, pathname + search))
    .sort((a, b) => b.path.length - a.path.length || Number(b.allow) - +a.allow)
  return hits[0]?.allow ?? true
}

export const crawlDelayMs = (body: string): number =>
  Math.max(0, ...mine(body).map((g) => (g.delay ?? 0) * 1000))
