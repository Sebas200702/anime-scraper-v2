/** Lecturas sueltas de `news_signal`. */
import { inArray } from 'drizzle-orm'
import { db } from '../../libs/db.js'
import { newsSignal } from '../../schemas/newsSignal.js'

export const knownNewsUrls = async (urls: string[]): Promise<Set<string>> => {
  if (urls.length === 0) return new Set()
  const rows = await db
    .select({ url: newsSignal.url })
    .from(newsSignal)
    .where(inArray(newsSignal.url, urls))
  return new Set(rows.map((r) => r.url))
}
