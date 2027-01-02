/**
 * Health/status del scraper (contenedor de Dokploy).
 *
 *   GET /health → 200 si la DB responde y hubo una corrida reciente; 503 si no.
 *   GET /stats  → cola por fuente/tipo/estado, vencidas, hot set, corridas.
 *
 * Mantiene el proceso vivo (los schedules de Dokploy hacen `docker exec` para
 * lanzar `incremental`) y le da a Dokploy un healthcheck real. Sin dominio
 * público sigue sirviendo para el HEALTHCHECK del contenedor.
 */
import { sql } from 'drizzle-orm'
import { CONFIG } from './config/config.js'
import { closeDb, db, pool } from './libs/db.js'
import {
  createEgressWatch,
  parseUnhealthyAfterMs,
} from './libs/egress/egress-health.js'
import { startEgress } from './libs/egress/start.js'
import { AnimeSamaProvider } from './libs/manga-providers/animesama-provider.js'
import { BakaInUaProvider } from './libs/manga-providers/bakainua-provider.js'
import { ChireadsProvider } from './libs/manga-providers/chireads-provider.js'
import { createMangaDbStore } from './libs/manga-providers/db-store.js'
import { FareeqXProvider } from './libs/manga-providers/fareeqx-provider.js'
import { FmTeamProvider } from './libs/manga-providers/fmteam-provider.js'
import { FreeWebNovelProvider } from './libs/manga-providers/freewebnovel-provider.js'
import { GoMangaProvider } from './libs/manga-providers/gomanga-provider.js'
import { InMangaProvider } from './libs/manga-providers/inmanga-provider.js'
import { KakuyomuProvider } from './libs/manga-providers/kakuyomu-provider.js'
import { KiryuuProvider } from './libs/manga-providers/kiryuu-provider.js'
import { KomikuProvider } from './libs/manga-providers/komiku-provider.js'
import { createDefaultStore } from './libs/manga-providers/kv-store-redis.js'
import { createMadaraNovelProviders } from './libs/manga-providers/madara-novel-provider.js'
import { MangaDexProvider } from './libs/manga-providers/mangadex-provider.js'
import { MangaFlixProvider } from './libs/manga-providers/mangaflix-provider.js'
import { MangaKatanaProvider } from './libs/manga-providers/mangakatana-provider.js'
import { MangaLibProvider } from './libs/manga-providers/mangalib-provider.js'
import { MangaLivreProvider } from './libs/manga-providers/mangalivre-provider.js'
import { MangaPillProvider } from './libs/manga-providers/mangapill-provider.js'
import { MangaWorldProvider } from './libs/manga-providers/mangaworld-provider.js'
import { ManhwaWebProvider } from './libs/manga-providers/manhwaweb-provider.js'
import { NovelBinProvider } from './libs/manga-providers/novelbin-provider.js'
import {
  NovelFullComProvider,
  NovelFullProvider,
} from './libs/manga-providers/novelfull-provider.js'
import { NovelManiaProvider } from './libs/manga-providers/novelmania-provider.js'
import { OlympusProvider } from './libs/manga-providers/olympus-provider.js'
import { QuanbenProvider } from './libs/manga-providers/quanben-provider.js'
import { RanobeLibProvider } from './libs/manga-providers/ranobelib-provider.js'
import { ReadNovelFullProvider } from './libs/manga-providers/readnovelfull-provider.js'
import { MangaProviderRegistry } from './libs/manga-providers/registry.js'
import { RemangaProvider } from './libs/manga-providers/remanga-provider.js'
import { RewayatClubProvider } from './libs/manga-providers/rewayatclub-provider.js'
import { ScanVfProvider } from './libs/manga-providers/scanvf-provider.js'
import { SyosetuProvider } from './libs/manga-providers/syosetu-provider.js'
import { TsundokuProvider } from './libs/manga-providers/tsundoku-provider.js'
import { WeebCentralProvider } from './libs/manga-providers/weebcentral-provider.js'
import { XiaoWazProvider } from './libs/manga-providers/xiaowaz-provider.js'
import { AnimeThemesMusicProvider } from './libs/music-providers/animethemes-provider.js'
import { createMusicDbStore } from './libs/music-providers/db-store.js'
import { DeezerPreviewProvider } from './libs/music-providers/deezer-preview-provider.js'
import { ItunesPreviewProvider } from './libs/music-providers/itunes-preview-provider.js'
import { LrclibLyricsProvider } from './libs/music-providers/lrclib-lyrics-provider.js'
import { MusicLyricsResolver } from './libs/music-providers/lyrics-resolver.js'
import { NeteaseLyricsProvider } from './libs/music-providers/netease-lyrics-provider.js'
import { MusicPreviewResolver } from './libs/music-providers/preview-resolver.js'
import { MusicProviderRegistry } from './libs/music-providers/registry.js'
import { AniLibriaProvider } from './libs/video-providers/anilibria-provider.js'
import { AnimeAv1Provider } from './libs/video-providers/animeav1-provider.js'
import { AnimeFenixProvider } from './libs/video-providers/animefenix-provider.js'
import {
  AnimeGratisEsProvider,
  AnimeGratisProvider,
} from './libs/video-providers/animegratis-provider.js'
import { AnimeSamaVideoProvider } from './libs/video-providers/animesama-video-provider.js'
import { AnimeWorldProvider } from './libs/video-providers/animeworld-provider.js'
import { AniWorldProvider } from './libs/video-providers/aniworld-provider.js'
import { AniyanProvider } from './libs/video-providers/aniyan-provider.js'
import { DocchiProvider } from './libs/video-providers/docchi-provider.js'
import { HentaiHavenProvider } from './libs/video-providers/hentaihaven-provider.js'
import { HStreamProvider } from './libs/video-providers/hstream-provider.js'
import { JkAnimeProvider } from './libs/video-providers/jkanime-provider.js'
import {
  LatanimeEsProvider,
  LatanimeProvider,
} from './libs/video-providers/latanime-provider.js'
import { MiruroProvider } from './libs/video-providers/miruro-provider.js'
import { MonosChinosProvider } from './libs/video-providers/monoschinos-provider.js'
import { NineAnimeProvider } from './libs/video-providers/nineanime-provider.js'
import { OpenSubtitlesProvider } from './libs/video-providers/opensubtitles-provider.js'
import { ProviderRegistry } from './libs/video-providers/registry.js'
import {
  TatakaiProvider,
  isTokoConfigured,
} from './libs/video-providers/tatakai-provider.js'
import { TioAnimeProvider } from './libs/video-providers/tioanime-provider.js'
import { WyzieSubtitleProvider } from './libs/video-providers/wyzie-subtitle-provider.js'
import { taskRepository } from './repositories/tasks.js'
import { createProviderServerHandler } from './server/providerServer.js'
import { discoveryWarnings } from './shared/discoveryWarnings.js'

const PORT = Number(process.env.PORT ?? 3000)
/** Una corrida hot cada 15 min; 8 h cubre el slow de 6 h con margen. */
const STALE_AFTER_MS =
  Number(process.env.HEALTH_STALE_SECONDS ?? 8 * 3600) * 1000
const STATUS_TOKEN = process.env.STATUS_TOKEN

// Before the registries below: their providers read PROVIDER_PROXY_URL.
const egress = startEgress()
const egressWatch = createEgressWatch(
  parseUnhealthyAfterMs(process.env.EGRESS_UNHEALTHY_AFTER_SECONDS)
)

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })

const dbOk = async (): Promise<boolean> => {
  try {
    await pool.query('SELECT 1')
    return true
  } catch {
    return false
  }
}

const lastRun = async () => {
  const rows = await db.execute(sql`
    SELECT id, source, mode, started_at, finished_at,
           tasks_processed, tasks_retried, tasks_blocked, tasks_dead_lettered
    FROM ingest.run
    WHERE finished_at IS NOT NULL
    ORDER BY started_at DESC LIMIT 1
  `)
  return (
    rows.rows as unknown as {
      id: number
      source: string
      mode: string
      started_at: string
      finished_at: string | null
      tasks_processed: number
      tasks_retried: number
      tasks_blocked: number
      tasks_dead_lettered: number
    }[]
  )[0]
}

const dueCount = async (): Promise<number> => {
  const rows = await db.execute(sql`
    SELECT count(*)::int AS count FROM ingest.task
    WHERE status = 'completed' AND refresh_after IS NOT NULL AND refresh_after <= now()
  `)
  return (rows.rows as unknown as { count: number }[])[0]?.count ?? 0
}

const authorized = (request: Request): boolean => {
  if (!STATUS_TOKEN) return true
  const header = request.headers.get('authorization') ?? ''
  return header === `Bearer ${STATUS_TOKEN}`
}

const health = async () => {
  const ok = await dbOk()
  if (!ok) {
    return json({ ok: false, db: false, error: 'DB no responde' }, 503)
  }

  const run = await lastRun()
  const due = await dueCount()
  const age = run?.finished_at
    ? Date.now() - new Date(run.finished_at).getTime()
    : null
  const stale = age !== null && age > STALE_AFTER_MS
  const egressStatus = egress?.monitor.status() ?? null
  const { down: egressDown, replace } = egressWatch(egressStatus, Date.now())
  const unhealthy = stale || replace

  return json(
    {
      ok: !unhealthy,
      db: true,
      uptimeSeconds: Math.floor(process.uptime()),
      due,
      stale,
      // Down past EGRESS_UNHEALTHY_AFTER_SECONDS: in-process recovery failed.
      // 503 (Swarm replaces the container) only if the tunnel had worked here.
      egressDown,
      egress: egressStatus,
      lastRun: run ?? null,
    },
    unhealthy ? 503 : 200
  )
}

const stats = async (source?: string) => {
  const [byType, byStatus, due, runs, hot, deadLetters] = await Promise.all([
    taskRepository.statsByType(),
    taskRepository.stats(source),
    taskRepository.dueByType(),
    taskRepository.recentRuns(10),
    taskRepository.hotAnimeIds(),
    db.execute(sql`
      SELECT split_part(coalesce(last_error, 'unknown'), ':', 1) AS kind,
             count(*)::int AS count
      FROM ingest.task WHERE status = 'dead_letter'
      GROUP BY 1 ORDER BY 2 DESC LIMIT 10
    `),
  ])

  const coverage = await db.execute(sql`
    SELECT status, count(*)::int AS count FROM anime GROUP BY 1 ORDER BY 2 DESC
  `)

  return json({
    ok: true,
    // S4: p. ej. falta MAL_CLIENT_ID → el descubrimiento no corre.
    warnings: discoveryWarnings(CONFIG.MAL_CLIENT_ID),
    hotAnime: hot.size,
    pending: byStatus,
    due,
    queue: byType.filter((row) => (source ? row.source === source : true)),
    deadLetters: deadLetters.rows,
    coverage: coverage.rows,
    runs,
  })
}

const providerRegistry = new ProviderRegistry(
  [
    new MiruroProvider({
      db,
      miruroOrigin: CONFIG.MIRURO_ORIGINS[0],
    }),
    new JkAnimeProvider(),
    // TatakaiProvider is registered only when TOKO_API_URL is set (no Toko sidecar by default).
    ...(isTokoConfigured()
      ? [
          new TatakaiProvider({
            origin: CONFIG.TOKO_API_URL,
            timeoutMs: CONFIG.TOKO_TIMEOUT_MS,
          }),
        ]
      : []),
    // AllAnimeProvider disabled: api.allanime.day CF managed challenge on every route. Code kept.
    // AnimePaheProvider disabled: .si TLS error, .org CF 403, .ru -> NXDOMAIN .su. Code kept.
    // AnimeKaiProvider disabled: permanently shut down; animekai.to parked. Code kept.
    new NineAnimeProvider(),
    new AniyanProvider(),
    // JustAnimeProvider disabled: core.justanime.to/api returns 403 (0/6 hits, ~3.1s avg wasted per resolve). Code kept.
    new AnimeAv1Provider(),
    // AnimeFlvProvider disabled: origin 522 on every route. Code kept.
    new TioAnimeProvider(),
    new AnimeFenixProvider(),
    new LatanimeProvider(),
    new LatanimeEsProvider(),
    // HenaojaraSubLatProvider disabled: origin 520 on every route. Code kept.
    // HenaojaraEsProvider is disabled: 0/15 lookups returned results in the
    // playback audit (app docs/reports/playback-sources-audit.md). Code kept.
    new AnimeGratisProvider(),
    new AnimeGratisEsProvider(),
    new MonosChinosProvider(),
    new AnimeSamaVideoProvider(),
    new DocchiProvider(),
    new AniLibriaProvider(),
    new AnimeWorldProvider(),
    // AniWorldProvider disabled: /r?t= redirects return 403 intermittently from datacenter/unauthenticated IPs. Code kept (vidmoly extractor active in embed-resolvers.ts).
    new HStreamProvider(),
    new HentaiHavenProvider(),
    // AnimeOnlineProvider / AnimeOnlineEsProvider disabled: animeonline.ninja NXDOMAIN; veranime.ninja CF 403. Code kept.
  ],
  db,
  [
    new OpenSubtitlesProvider(),
    ...(process.env.WYZIE_API_KEY?.trim()
      ? [new WyzieSubtitleProvider({ apiKey: process.env.WYZIE_API_KEY.trim() })]
      : []),
  ]
)

// Music source plugins: add new providers to this array.
const musicStore = createMusicDbStore()
const musicRegistry = new MusicProviderRegistry(
  [new AnimeThemesMusicProvider()],
  musicStore
)
// 30 s try-before-play previews (never a player source), keyless providers.
const previewResolver = new MusicPreviewResolver(
  [new ItunesPreviewProvider(), new DeezerPreviewProvider()],
  musicStore
)
// NetEase and LRCLIB race in parallel; Uta-Net plain text only as fallback.
const lyricsResolver = new MusicLyricsResolver(
  [new NeteaseLyricsProvider(), new LrclibLyricsProvider()],
  [
    // UtaNetLyricsProvider disabled: CF challenge on every route. Code kept.
  ],
  musicStore
)

// Manga source plugins (on-demand, silent): add new providers to this array.
// Probed and skipped (2027-01):
// - ComicK (api.comick.dev): unlocked with impit, but /chapter/* returns empty md_images (external links only, e.g. MangaPlus).
// - m440.in (es): search + reader work, but intermediate chapters are encrypted client-side in UsaPoncho/exis.js (not rescued).
// - Bato.to: closed ("THIS WEBSITE HAS BEEN CLOSED"); batotoo.com TLS error.
// - MangaPark: .net ECONNRESET, .io TLS error.
// - AllManga (api.allanime.day): chapterPages returns NEED_CAPTCHA.
// - ZonaTMO / VisorTMO: DNS ENOTFOUND/EAI_AGAIN.
// - IkigaiMangas: 401 Unauthenticated.
// - LekManga / 3asq / MangaKakalot.gg: CF challenge.
// - MangaTR: DDoS-Guard 403.
// - Atsumaru / ReadManga: 404.
// - MangaPlus: 403 Forbidden (nginx) via browser UAs; MangaReader.to / WeebDex: timeout.
// Novel text sources probed and skipped (2027-01):
// - SkyNovels API: 410 APP_UPDATE_REQUIRED.
// - tatakai.me (api.tatakai.me): metadata-only API (/api/v3/manga/search, /api/v3/novel/home); chapters come from external user extensions.
// - novelasligeras.net / centralnovel.com: 403 / CF challenge (direct and WARP).
// - novelasligeras.org / NovelCool (en/es): DNS EAI_AGAIN / timeout.
const mangaRegistry = new MangaProviderRegistry(
  [
    new MangaDexProvider(),
    new MangaLibProvider(),
    new RemangaProvider(),
    new MangaLivreProvider(),
    new WeebCentralProvider(),
    new ManhwaWebProvider(),
    new OlympusProvider(),
    // NovelCoolProvider disabled: DNS EAI_AGAIN/timeout on every subdomain. Code kept.
    new MangaPillProvider(),
    new MangaKatanaProvider(),
    new InMangaProvider(),
    new MangaFlixProvider(),
    new ScanVfProvider(),
    new FmTeamProvider(),
    new AnimeSamaProvider(),
    new KiryuuProvider(),
    new KomikuProvider(),
    new FareeqXProvider(),
    new GoMangaProvider(),
    new MangaWorldProvider(),
    // Text-format light novel / novel providers (isolated by contentFormat='text').
    new RanobeLibProvider(),
    new FreeWebNovelProvider(),
    new NovelBinProvider(),
    new NovelFullProvider(),
    new NovelFullComProvider(),
    new ReadNovelFullProvider(),
    new ChireadsProvider(),
    new XiaoWazProvider(),
    new NovelManiaProvider(),
    new TsundokuProvider(),
    new SyosetuProvider(),
    new KakuyomuProvider(),
    new QuanbenProvider(),
    new RewayatClubProvider(),
    new BakaInUaProvider(),
    ...createMadaraNovelProviders(),
  ],
  createMangaDbStore(),
  { cacheStore: createDefaultStore() }
)

const providerHandler = createProviderServerHandler({
  resolveMusic: (musicId) => musicRegistry.resolve(musicId),
  resolvePreview: (musicId) => previewResolver.resolve(musicId),
  resolveLyrics: (musicId) => lyricsResolver.resolve(musicId),
  startMangaResolve: (request) => mangaRegistry.startResolve(request),
  resolveMangaPages: (provider, ref, language) =>
    mangaRegistry.resolvePages(provider, ref, language),
  resolve: (request) => providerRegistry.resolveAndPromote(request),
  start: (request) => providerRegistry.startResolveAndPromote(request),
  secret: process.env.PROVIDER_SERVICE_SECRET,
  providerIds: providerRegistry.providerIds,
  subtitleProviderIds: providerRegistry.subtitleProviderIds,
})

const server = Bun.serve({
  port: PORT,
  async fetch(request) {
    const url = new URL(request.url)

    if (url.pathname === '/health') return await health()

    if (
      url.pathname === '/v1/resolve' ||
      url.pathname === '/v1/resolve-music' ||
      url.pathname === '/v1/resolve-preview' ||
      url.pathname === '/v1/resolve-lyrics' ||
      url.pathname === '/v1/resolve-manga' ||
      url.pathname === '/v1/resolve-manga-pages'
    ) {
      return await providerHandler(request)
    }

    if (url.pathname === '/stats') {
      if (!authorized(request))
        return json({ ok: false, error: 'unauthorized' }, 401)
      return await stats(url.searchParams.get('source') ?? undefined)
    }

    return json({ ok: false, error: 'not found' }, 404)
  },
})

console.log(`🩺 status server en :${server.port}`)

let shuttingDown = false
const shutdown = async () => {
  if (shuttingDown) return
  shuttingDown = true
  server.stop()
  await egress?.stop()
  await closeDb().catch(() => {})
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
