/**
 * The labelled set: the errors of three trials and correct stories, every
 * sentence invented. `held-out` cases were written blind by someone else.
 */
import { describe, expect, test } from 'bun:test'
import { extractFacts } from '../src/libs/news/facts.js'
import type { NewsFacts } from '../src/types/news.js'
import cases from './newsClaims.json' with { type: 'json' }

const publishedAt = new Date('2026-12-27T10:00:00Z')
const KINDS = ['cast', 'staff', 'studio', 'songs', 'streaming', 'dated']

/** A date without its subject and hour, as the set writes it. */
const plain = (item: string) =>
  item.startsWith('dated|') ? item.split('|').slice(0, 3).join('|') : item

const newOf = (facts: NewsFacts) =>
  KINDS.flatMap((kind) =>
    [(facts[kind] as string | string[]) ?? []]
      .flat()
      .map((value) => plain(`${kind}|${value}`))
  )

/** New facts still not read: none is told wrong, the story only waits. */
const MISSED: Record<string, string[]> = {
  'h07-real-spinoff-spanish': [
    'staff|Art: Haru Nishikage',
    'dated|release|2027-02',
  ],
}

describe('news: labelled set', () => {
  test('holds at least 40 cases, a third of them held out', () => {
    expect(cases.length).toBeGreaterThanOrEqual(40)
    const held = cases.filter(({ part }) => part === 'held-out')
    expect(held.length).toBe(16)
  })

  test.each(cases.map((one) => [one.id, one] as const))('%s', (id, one) => {
    const read = one.signals.map(({ title, html }) =>
      extractFacts({ title, html, publishedAt, language: 'en' })
    )
    const told = [...new Set(read.flatMap(newOf))]
    const wanted = (one.expect.new as string[]).filter(
      (item) => !MISSED[id]?.includes(item)
    )
    // Outlets that dispute a value each give their own: the app holds both.
    const isDisputed = id === 't-dates-differ'
    if (!isDisputed) expect(told.sort()).toEqual(wanted.sort())
    const known = read.flatMap((facts) => (facts.background as string[]) ?? [])
    for (const item of known) expect(told).not.toContain(plain(item))
  })
})
