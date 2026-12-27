/** The sources of one entity as one record: first column wins, lists capped. */
import type { Draft, EntityKind } from '../../types/entityFacts.js'
import { isPublicAlias } from './aliases.js'
import { emptyDraft, fold } from './values.js'

export const MAX_PER_KIND = 20
/** A long career passes 20 awards early in the alphabet. */
export const MAX_AWARDS = 80

/** `drafts` in order of trust. */
export const mergeDrafts = (
  kind: EntityKind,
  name: string,
  drafts: Draft[]
): Draft => {
  const out = emptyDraft()
  const names = new Set([fold(name)])
  const nameWords = fold(
    name
      .split(/[,\s]+/)
      .reverse()
      .join('')
  )
  names.add(nameWords)
  const own = [name]
  for (const draft of drafts)
    for (const [column, value] of Object.entries(draft.columns)) {
      out.columns[column] ??= value
      if (column === 'name_native' || column === 'name_kanji') {
        names.add(fold(String(value)))
        own.push(String(value))
      }
    }
  const seen = new Set<string>()
  const counts = new Map<string, number>()
  for (const fact of drafts.flatMap((d) => d.facts)) {
    const key = `${fact.kind}|${fold(fact.value)}`
    const count = counts.get(fact.kind) ?? 0
    if (
      seen.has(key) ||
      count >= (fact.kind === 'award' ? MAX_AWARDS : MAX_PER_KIND)
    )
      continue
    if (fact.kind === 'alias' && names.has(fold(fact.value))) continue
    const person = kind === 'staff' || kind === 'artist'
    if (fact.kind === 'alias' && person && !isPublicAlias(fact.value, own))
      continue
    seen.add(key)
    counts.set(fact.kind, count + 1)
    out.facts.push({ ...fact, position: count })
  }
  out.ids = [
    ...new Map(
      drafts.flatMap((d) => d.ids).map((i) => [`${i.source}|${i.value}`, i])
    ).values(),
  ]
  out.links = drafts.flatMap((d) => d.links)
  return out
}
