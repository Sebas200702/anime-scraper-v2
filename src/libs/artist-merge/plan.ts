/**
 * Which rows are one artist. Groups come from exact evidence; inside a group
 * each row is judged against the kept one. A row in doubt stays apart.
 */
import type { ArtistRow, Plan, ThemesEntry } from '../../types/artistMerge.js'
import {
  barePart,
  creditParts,
  fold,
  nameKeys,
  outerName,
  parseName,
  sameName,
} from './names.js'
import { collabParts, ident, memberCheck, shares } from './relations.js'

const unionFind = () => {
  const parent = new Map<number, number>()
  const find = (x: number): number => {
    const p = parent.get(x) ?? x
    if (p === x) return x
    const root = find(p)
    parent.set(x, root)
    return root
  }
  return {
    find,
    join: (a: number, b: number) => {
      parent.set(find(a), find(b))
    },
  }
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

export const buildPlan = (rows: ArtistRow[], themes: ThemesEntry[]): Plan => {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const byMal = new Map<number, number[]>()
  const byKey = new Map<string, number[]>()
  const byWhole = new Map<string, number[]>()
  for (const r of rows) {
    if (r.malId) push(byMal, r.malId, r.id)
    for (const key of new Set(nameKeys(parseName(r.name).base)))
      push(byKey, key, r.id)
    for (const key of new Set(nameKeys(r.name))) push(byWhole, key, r.id)
  }

  const evidence = unionFind()
  for (const r of rows)
    for (const other of byMal.get(r.themesPersonId ?? -1) ?? [])
      if (other !== r.id) evidence.join(r.id, other)
  for (const entry of themes) {
    const shows = new Set(entry.anime)
    const found = new Set(entry.malIds.flatMap((m) => byMal.get(m) ?? []))
    for (const name of entry.names)
      for (const key of nameKeys(name))
        for (const id of byWhole.get(key) ?? [])
          if (byId.get(id)?.anime.some((n) => shows.has(n))) found.add(id)
    const [first, ...rest] = [...found].sort((a, b) => a - b)
    for (const id of rest) evidence.join(first as number, id)
  }

  // Rows the evidence cannot see: one name and a shared anime.
  const all = unionFind()
  for (const r of rows) all.join(r.id, evidence.find(r.id))
  for (const ids of byKey.values())
    for (const a of ids)
      for (const b of ids)
        if (a < b && shares(byId.get(a)!, byId.get(b)!)) all.join(a, b)

  const groups = new Map<number, ArtistRow[]>()
  for (const r of rows) push(groups, all.find(r.id), r)

  const names = new Map<string, ArtistRow[]>()
  for (const r of rows) push(names, fold(r.name), r)
  const listed = memberCheck(themes)
  const isMember = (member: ArtistRow, group: ArtistRow) =>
    listed(member, group) === 'member'

  const plan: Plan = {
    merges: [],
    collabs: [],
    members: [],
    unlinks: [],
    doubts: [],
  }
  const handled = new Set<number>()
  const merged = new Set<number>()
  const bySize = (a: ArtistRow, b: ArtistRow) =>
    Number(!!b.malId) - Number(!!a.malId) || b.songs - a.songs || a.id - b.id

  const apart = (row: ArtistRow, keep: ArtistRow, reason: string) => {
    const found = collabParts(row, (name) => names.get(name) ?? [])
    if (found.length > 0) {
      plan.collabs.push({ row: ident(row), parts: found })
      return
    }
    plan.doubts.push({ row: ident(row), keep: ident(keep), reason })
  }

  const settle = (group: ArtistRow[], source: 'evidence' | 'name_only') => {
    if (group.length < 2) return
    const [keep, ...others] = [...group].sort(bySize) as [
      ArtistRow,
      ...ArtistRow[],
    ]
    const drop: Plan['merges'][number]['drop'] = []
    // A member is never merged into its group; its own rows are one artist.
    const members = others.filter((r) => isMember(r, keep) || isMember(keep, r))
    const fresh = members.filter((r) => !handled.has(r.id))
    if (fresh.length > 0) {
      const [first] = fresh.sort(bySize) as [ArtistRow]
      const [member, band] = isMember(first, keep)
        ? [first, keep]
        : [keep, first]
      plan.members.push({
        group: ident(band),
        member: ident(member),
        source: 'animethemes',
      })
      settle(fresh, source)
      for (const r of fresh) handled.add(r.id)
    }
    for (const row of others) {
      if (members.includes(row)) continue
      const verdict = judge(row, keep, source === 'evidence')
      if (verdict.evidence) {
        drop.push({ ...ident(row), evidence: verdict.evidence })
        merged.add(row.id)
      } else if (!handled.has(row.id)) apart(row, keep, verdict.reason)
      handled.add(row.id)
    }
    if (drop.length > 0) plan.merges.push({ keep: ident(keep), drop, source })
  }

  // What outside evidence joins is merged; a name alone is only reported.
  const proven = new Map<number, ArtistRow[]>()
  for (const r of rows) push(proven, evidence.find(r.id), r)
  for (const group of proven.values()) settle(group, 'evidence')
  for (const group of groups.values())
    settle(
      group.filter((r) => !merged.has(r.id)),
      'name_only'
    )
  return plan

  function judge(row: ArtistRow, keep: ArtistRow, joined: boolean) {
    const no = (reason: string) => ({ evidence: null, reason })
    if (row.malId && keep.malId && row.malId !== keep.malId)
      return no('two different MAL ids')
    const { base, native } = parseName(row.name)
    const kept = parseName(keep.name)
    const natives = new Set(keep.natives.map(fold))
    // Without outside evidence, a native form in parentheses must be the
    // kept row's, when known.
    if (!joined && native && natives.size > 0 && !natives.has(fold(native)))
      return no('the native form in parentheses is another one')
    // Featured guests make a collaboration, not the same artist.
    const noted = joined && !/\b(?:feat|ft|featuring)\b/i.test(row.name)
    // A stage name keeps its own discography; the listed membership is wrong.
    const stage = listed(row, keep) === 'stage'
    if (stage || listed(keep, row) === 'stage') {
      const [member, band] = stage ? [row, keep] : [keep, row]
      const listedTwice = plan.unlinks.some(
        (u) => u.group.id === band.id && u.member.id === member.id
      )
      if (!listedTwice)
        plan.unlinks.push({ group: ident(band), member: ident(member) })
      return no('a stage name stays apart')
    }
    const own = outerName(row.name)
    const theirs = outerName(keep.name)
    const bare = [theirs, ...keep.natives].some((n) => barePart(own, n))
    const short = bare || row.natives.some((n) => barePart(theirs, n))
    if (short && !sameName(own, theirs))
      return no('a bare part of a name is never enough')
    let found: string | null = null
    if (sameName(base, kept.base)) found = 'same name'
    else if (noted && sameName(outerName(row.name), outerName(keep.name)))
      found = 'same name with a note'
    else if (natives.has(fold(base)) || (native && natives.has(fold(native))))
      found = 'native name'
    else if (keep.aliases.some((a) => sameName(a, base))) found = 'alias'
    else if (row.themesPersonId && row.themesPersonId === keep.malId)
      return no('AnimeThemes gives the id but no source gives the name')
    if (!found) return no('names differ and no source joins them')
    if (!shares(keep, row)) return no(`${found} but no shared anime`)
    return { evidence: `${found}, shared anime`, reason: '' }
  }
}
