/** What a stored signal keeps when its URL is read again. */
import type { NewsFacts, NewsItem } from '../../types/news.js'
import { newsFeed } from './feeds.js'

/**
 * Labels of two readings are never mixed. A page's reading beats the feed's;
 * an outlet without pages is always its feed, read again.
 */
export const factsAfter = (
  before: NewsFacts,
  item: NewsItem,
  feed: string
): NewsFacts => {
  const { malIds, candidates } = before
  const { reader } = item.facts
  const isFeedOnly = !!reader && !newsFeed(feed)?.articlePages
  if (!item.enriched && !isFeedOnly && before.labelled === true)
    return { ...before, ...(reader && { reader }) }
  return {
    ...item.facts,
    ...(malIds && { malIds }),
    ...(candidates && { candidates }),
  }
}
