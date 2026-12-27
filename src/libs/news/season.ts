/**
 * Which entries the source declares are the headline's season. Never
 * falls back to an earlier one: without it in the catalog, no link.
 */
import { eventsOf } from './event.js'
import { designator, norm } from './titles.js'
import { quotedIn } from './work.js'

export const namesEntry = (headline: string) => {
  const { events, work, season } = eventsOf(headline)
  // "New 'Ikkitousen' Anime 'Archetype Advent'": the franchise is not enough.
  const part = quotedIn(headline).find((q) => q !== work)
  const isNewPart = events[0] === 'new-anime' && /^new\b/i.test(headline)

  return (titles: string[]): boolean => {
    if (season) {
      const found = titles.map(designator).find(Boolean) ?? null
      return found === season || (season === '1' && found === null)
    }
    if (!isNewPart) return true
    return !!part && titles.some((t) => norm(t).includes(norm(part)))
  }
}
