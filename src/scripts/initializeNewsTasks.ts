import { newsReady } from '../libs/news/enabled.js'
import { newsFeeds } from '../libs/news/feeds.js'
import { taskRepository } from '../repositories/tasks.js'

/** Una tarea por feed encendido. Idempotente (`ON CONFLICT DO NOTHING`). */
export const initializeNewsTasks = async () => {
  if (!(await newsReady())) return
  const created = await taskRepository.createManyTasks(
    newsFeeds()
      .filter((feed) => feed.enabled)
      .map((feed) => ({
        source: 'news',
        entityId: `news_${feed.id}`,
        taskType: 'news_feed_hydration',
        priority: 15,
        payload: { feed: feed.id },
      }))
  )
  console.log(`✓ Created ${created} news tasks`)
}
