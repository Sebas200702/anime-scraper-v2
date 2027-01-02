/** Headlines read as the scraper reads them, for the grouping specs. */
import { expect } from 'bun:test'
import { eventsOf } from '../../src/libs/news/event.js'
import { type Signal, sameStory } from '../../src/libs/news/group.js'
import { worksOf } from '../../src/repositories/news/stories.js'
import type { NewsStoryType } from '../../src/types/news.js'

export const read = (
  sourceId: string,
  title: string,
  type: NewsStoryType = 'other',
  entities: string[] = []
): Signal => {
  const { events, work, season } = eventsOf(title)
  return {
    sourceId,
    title,
    type,
    entities,
    events,
    season,
    works: worksOf(events.length ? work : undefined, new Map()),
  }
}

export const score = (a: Signal, b: Signal) => {
  expect(sameStory(a, b)).toBe(sameStory(b, a))
  return sameStory(a, b)
}
export const pair = (a: string, b: string, type: NewsStoryType = 'other') =>
  score(read('ann', a, type), read('mal', b, type))
