/** Interruptor global (`NEWS=off`) y presencia de las tablas de la app. */
import { sql } from 'drizzle-orm'
import { db } from '../db.js'

let logged = ''

const off = (reason: string): false => {
  // Una línea por motivo y proceso.
  if (logged !== reason) console.log(`news: nada que hacer (${reason})`)
  logged = reason
  return false
}

/** `NEWS_PAGES=off` leaves every outlet on its feed. */
export const pagesEnabled = (): boolean =>
  process.env.NEWS_PAGES?.toLowerCase() !== 'off'

export const newsReady = async (): Promise<boolean> => {
  if (process.env.NEWS?.toLowerCase() === 'off') return off('NEWS=off')
  const found = await db.execute(
    sql`SELECT to_regclass('news_signal') IS NOT NULL AS ok`
  )
  return found.rows[0]?.ok ? true : off('falta la tabla news_signal')
}
