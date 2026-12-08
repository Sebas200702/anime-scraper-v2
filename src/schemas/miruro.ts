/**
 * Staging local del scraper para la fuente Miruro (change `miruro-source`).
 *
 * NO es un espejo de anidev-v2: este archivo vive fuera del mapa de
 * `scripts/mirrorSchema.ts` (mismo patrón scraper-local que `ingest.ts`); el
 * DDL es del scraper y las migraciones locales lo crean en `drizzle/`.
 */

import {
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * Identidad de un título de Miruro por `anilist_id` (la columna que ya existe
 * en el catálogo). El `token` es un alias de ruteo opaco que se guarda tal
 * como llega (nunca se invierte ni sintetiza) para armar URLs minteables
 * `/watch/{token}/{slug}?ep={n}&audio={sub|dub}`. La disponibilidad Sub/Dub se
 * deriva de los conteos (`n <= subCount` / `n <= dubCount`), y `domain`
 * registra qué dominio sirvió la captura (Miruro rota dominios).
 */
export const miruroTitle = pgTable(
  'miruro_title',
  {
    id: serial('id').primaryKey(),
    token: text('token').notNull(),
    slug: text('slug').notNull(),
    anilistId: integer('anilist_id').notNull(),
    malId: integer('mal_id'),
    subCount: integer('sub_count').notNull(),
    dubCount: integer('dub_count').notNull(),
    domain: text('domain').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('miruro_title_token_unique').on(t.token),
    uniqueIndex('miruro_title_anilist_id_unique').on(t.anilistId),
  ]
)

export type MiruroTitle = typeof miruroTitle.$inferSelect

/**
 * Video source of one Miruro episode (S5): one row per
 * (token, episodeNumber, audio, provider, serverName) — finer than anidev's
 * upstream unique key `(episodeId, provider, audio)` to preserve
 * server-level rows. `sealedSrc` stores the DURABLE sealed stream token:
 * `seal(resolvedUrl)` with the static XOR key from the SSR (nothing
 * session-bound) — the only value anidev's proxy can unseal to rebuild the
 * URL and re-seal it towards keeply (s1/s2). The scraper NEVER unseals: it
 * seals the resolved URL the watch SSR already carries and stores the token
 * as-is.
 *
 * `audio`/`format` are text validated in the builder (`sub|dub`,
 * `hls|mp4|webm`), following the `miruro_title` staging pattern. The
 * serverName-null case exists in the anidev shape but the builder requires
 * it non-null: without a server name there is no refresh key.
 */
export const miruroEpisode = pgTable(
  'miruro_episode',
  {
    id: serial('id').primaryKey(),
    token: text('token').notNull(),
    episodeNumber: integer('episode_number').notNull(),
    audio: text('audio').notNull(),
    provider: text('provider').notNull(),
    serverName: text('server_name'),
    format: text('format').notNull(),
    quality: text('quality'),
    headers: jsonb('headers').$type<Record<string, string>>(),
    sealedSrc: text('sealed_src').notNull(),
    priority: integer('priority').notNull().default(100),
    fetchedAt: timestamp('fetched_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('miruro_episode_row_unique').on(
      t.token,
      t.episodeNumber,
      t.audio,
      t.provider,
      t.serverName
    ),
  ]
)

// Select types for the miruro staging tables live in
// `src/libs/miruro/miruro-types.ts` (`MiruroTitleRow`, `MiruroEpisodeRow`,
// `MiruroEpisodeSubtitleRow`); `MiruroEpisode` there is the `/info` episode
// shape from the T8 parser, so the row types avoid the name here.

/**
 * Subtitles of one Miruro episode (S5): the SSR tracks live per provider and
 * differ between providers (sun serves WEBVTT disguised as `.jpeg`, bee/hop
 * as `.vtt`, knob as `.srt`), so `provider` is part of the key — without it,
 * two providers carrying the same language would overwrite each other. Same
 * payload shape as anidev's `episode_subtitle` (language + src verbatim from
 * the upstream; the anidev proxy normalizes to text/vtt) with
 * `(token, episodeNumber)` as the staging identity of the episode. The
 * unique key includes `src` because the SSR carries several tracks of the
 * same language per provider (two `sp` entries in sun with different files).
 */
export const miruroEpisodeSubtitle = pgTable(
  'miruro_episode_subtitle',
  {
    id: serial('id').primaryKey(),
    token: text('token').notNull(),
    episodeNumber: integer('episode_number').notNull(),
    provider: text('provider').notNull(),
    language: text('language').notNull(),
    src: text('src').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('miruro_episode_subtitle_unique').on(
      t.token,
      t.episodeNumber,
      t.provider,
      t.language,
      t.src
    ),
  ]
)
