/** An item about to be stored, as grouping reads it. */
import type { Signal } from '../../libs/news/group.js'
import type { Link } from '../../libs/news/match.js'
import type { CatalogIndex } from '../../libs/news/titles.js'
import type { NewsEvent, NewsItem } from '../../types/news.js'
import { worksOf } from './stories.js'

export const signalOf = (
  feed: string,
  item: NewsItem,
  links: Link[],
  index: CatalogIndex
): Signal => {
  const { events, eventSeason, eventWork, eventAliases } = item.facts
  return {
    sourceId: feed,
    type: item.type,
    title: item.title,
    entities: links.map((l) => `${l.type}:${l.id}`),
    events: events as NewsEvent[] | undefined,
    season: eventSeason as string | undefined,
    works: worksOf(
      eventWork as string | undefined,
      index,
      eventAliases as string[] | undefined
    ),
  }
}
