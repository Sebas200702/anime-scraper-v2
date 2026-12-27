/**
 * Del feed a señales: tipo de historia y hechos. El texto de la fuente muere
 * aquí.
 */
import { classify } from '../libs/news/classify.js'
import { extractFacts } from '../libs/news/facts.js'
import type { RawFeed } from '../services/news.js'
import type { ScrapingTask } from '../types/index.js'
import type { NewsFeedResult } from '../types/news.js'

export const processNewsFeed = (
  raw: RawFeed | null,
  task: ScrapingTask
): NewsFeedResult | null =>
  raw && {
    taskId: task.id,
    feed: raw.feed.id,
    state: raw.state,
    items: raw.entries.map((entry) => ({
      url: entry.url,
      title: entry.title,
      publishedAt: entry.publishedAt,
      type: classify(entry.title),
      refs: entry.refs,
      enriched: entry.enriched,
      facts: extractFacts({
        title: entry.title,
        html: entry.html,
        publishedAt: entry.publishedAt,
        language: raw.feed.language,
      }),
    })),
  }
