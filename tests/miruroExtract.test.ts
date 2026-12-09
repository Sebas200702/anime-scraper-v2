import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { MiruroParseError } from '../src/libs/miruro/miruro-error.js'
import {
  extractChunks,
  extractMiruroInlinePayloads,
} from '../src/libs/miruro/miruro-extract.js'
import {
  parseAnimeInfo,
  parseEpisodes,
} from '../src/libs/miruro/miruro-info.js'
import { buildMiruroTitle } from '../src/libs/miruro/miruro-title.js'

const HXH_TOKEN = 'oUHRYVJC-4brxzF2RsryjfhQOzTG7xG0'
const hxhHtml = readFileSync(
  new URL('./fixtures/miruro/hxh-2011-info.html', import.meta.url),
  'utf-8'
)

/** Fixtures de las variantes de SSR que el parser no soportaba (T8-ext). */
const WANMEI_TOKEN = 'BLY-D2xiyRcFrSiFz3habj0m5kiWZJgH'
const wanmeiHtml = readFileSync(
  new URL('./fixtures/miruro/wanmei-shijie-7-info.html', import.meta.url),
  'utf-8'
)
const TANUKI_TOKEN = 'n0lxjawKFl_Ahk55_d2aGKM3mKc4mOT3'
const tanukiHtml = readFileSync(
  new URL('./fixtures/miruro/tanuki-to-kitsune-tv-info.html', import.meta.url),
  'utf-8'
)
const DEMVAMPS_TOKEN = 'sUrg7GRd9AkFX3Sc0TmeYuzr7BXR0569'
const demvampsHtml = readFileSync(
  new URL('./fixtures/miruro/demvamps-info.html', import.meta.url),
  'utf-8'
)
const discoverHtml = readFileSync(
  new URL('./fixtures/miruro/discover.html', import.meta.url),
  'utf-8'
)

/** Chunk SSR devalue tal como Miruro lo escribe en un <script> inline. */
const chunkScript = (id: number, payload: string): string =>
  `<script>__sveltekit_jjd15k.resolve(${id}, () => ${payload})</script>`

// String.raw: el payload debe llevar las barras invertidas tal cual (escapes JS).
const episodesPayload = String.raw`[[{episode_number:1,title:'It\'s Here',synopsis:'A \'quoted\' word',skip_times:[{kind:'op',start_seconds:.5,end_seconds:12}]},{episode_number:2,title:null,skip_times:null}]]`
const episodesHtml = chunkScript(6, episodesPayload)

const dublessPayload = String.raw`[[{anime:{id:'tok-dubless',external_ids:{anilist:['777'],animeschedule:['dubless-anime']},title:{romaji:'Dubless Anime'},episode_counts:{raw:4,sub:null,dub:2},description:'una descripcion'}}]]`
const dublessHtml = chunkScript(3, dublessPayload)

const noAnilistHtml = chunkScript(
  1,
  String.raw`[[{anime:{id:'tok-no-anilist',external_ids:{animeschedule:['s']},title:{romaji:'X'},episode_counts:{raw:1,sub:1,dub:1}}}]]`
)

const bootstrapOnlyHtml = [
  '<script>{ const deferred = new Map(); __sveltekit_jjd15k = { base: "/" } }</script>',
  '<script>window.__GEO__="CO"</script>',
].join('\n')

describe('extractChunks (HTML mínimo escrito a mano, sin red)', () => {
  test('extrae cada chunk por id e ignora los scripts que no son chunks', () => {
    const html = [
      bootstrapOnlyHtml,
      chunkScript(3, '[{a:1}]'),
      chunkScript(6, '[[{b:2}]]'),
    ].join('\n')

    const chunks = extractChunks(html)
    expect(chunks.size).toBe(2)
    expect(chunks.get(3)).toEqual([{ a: 1 }])
    expect(chunks.get(6)).toEqual([[{ b: 2 }]])
  })

  test('HTML sin chunks → Map vacía (el error de "sin datos" es de los parsers)', () => {
    expect(extractChunks('<html><body>sin chunks</body></html>').size).toBe(0)
    expect(extractChunks(bootstrapOnlyHtml).size).toBe(0)
  })

  test('id de chunk duplicado → MiruroParseError (nunca sobrescribe en silencio)', () => {
    const html = chunkScript(1, '[{a:1}]') + chunkScript(1, '[{a:2}]')
    expect(() => extractChunks(html)).toThrow(MiruroParseError)
  })

  test('payload con código ejecutable se rechaza sin evaluarlo (límite de confianza)', () => {
    // Si la implementación usara new Function/eval, la asignación correría y
    // la sonda quedaría seteada en globalThis.
    const html = chunkScript(
      1,
      '(globalThis.__miruroPoisonProbe = true, {ok:1})'
    )
    expect(() => extractChunks(html)).toThrow(MiruroParseError)
    expect(
      (globalThis as Record<string, unknown>).__miruroPoisonProbe
    ).toBeUndefined()
  })
})

describe('extractChunks: payloads en forma uneval (devalue@4.3.x, fixture tanuki)', () => {
  test('la fixture tanuki tiene chunks uneval y se decodifican sin eval', () => {
    const chunks = extractChunks(tanukiHtml)
    expect(chunks.size).toBe(6)
    // El chunk de cards y el cluster viven en forma uneval: tras decodificar,
    // el cluster contiene el anime canónico con external_ids.
    const values = [...chunks.values()]
    const jsons = values.map((v) => JSON.stringify(v) ?? '')
    const clusterJson = jsons.find((s) => s?.includes('"cluster_id"'))
    expect(clusterJson).toBeDefined()
    expect(clusterJson).toContain(TANUKI_TOKEN)
    expect(clusterJson).toContain('animeschedule')
  })

  test('los chunks vacíos de una página detail-only no lanzan', () => {
    const chunks = extractChunks(wanmeiHtml)
    expect(chunks.size).toBe(6)
    for (const value of chunks.values()) {
      const json = JSON.stringify(value)
      expect(json === '[[]]' || json === '[null]').toBe(true)
    }
  })

  test('chunk uneval hostil se rechaza sin evaluar (sonda anti-eval en forma uneval)', () => {
    const html = chunkScript(
      1,
      String.raw`(function(a){a.x=(globalThis.__miruroPoisonChunk = 1);return {v:a}}({}))`
    )
    expect(() => extractChunks(html)).toThrow(MiruroParseError)
    expect(
      (globalThis as Record<string, unknown>).__miruroPoisonChunk
    ).toBeUndefined()
  })
})

describe('extractMiruroInlinePayloads: entradas inline de kit.start (kit.start data: [...])', () => {
  test('página detail-only (wanmei): el anime canónico vive en data.detail', () => {
    const payloads = extractMiruroInlinePayloads(wanmeiHtml)
    expect(payloads.length).toBe(2)
    const detailEntry = payloads.find(
      (p) =>
        p !== null &&
        typeof p === 'object' &&
        !Array.isArray(p) &&
        'detail' in (p as Record<string, unknown>)
    ) as Record<string, unknown> | undefined
    expect(detailEntry).toBeDefined()
    const detail = detailEntry?.detail as Record<string, unknown>
    expect(detail.id).toBe(WANMEI_TOKEN)
    expect(detail.format).toBe('ONA')
  })

  test('los marcadores defer quedan como sentinel {defer:N} (los valores viven en los chunks)', () => {
    const payloads = extractMiruroInlinePayloads(wanmeiHtml)
    const detailEntry = payloads.find(
      (p) =>
        p !== null &&
        typeof p === 'object' &&
        'detail' in (p as Record<string, unknown>)
    ) as Record<string, unknown>
    expect(detailEntry.characters).toEqual({ defer: 1 })
    expect(detailEntry.episodes).toEqual({ defer: 6 })
  })

  test('página discover: la entrada uneval se decodifica y trae los spotlights', () => {
    const payloads = extractMiruroInlinePayloads(discoverHtml)
    expect(payloads.length).toBe(2)
    const spotlightsEntry = payloads.find(
      (p) =>
        p !== null &&
        typeof p === 'object' &&
        'spotlights' in (p as Record<string, unknown>)
    ) as Record<string, unknown> | undefined
    expect(spotlightsEntry).toBeDefined()
    const spotlights = spotlightsEntry?.spotlights as Array<
      Record<string, unknown>
    >
    expect(spotlights.length).toBe(12)
    expect(spotlights[0]?.externalIds).toBeDefined()
    // La primera card del lens por defecto de /discover es una serie TV
    // (Darwin's Game); el fixture de type=movie trae MOVIE primero.
    expect(spotlights[0]?.format).toBe('TV')
  })

  test('HTML sin kit.start → lista vacía (el error de "sin datos" es de los parsers)', () => {
    expect(
      extractMiruroInlinePayloads('<html><body>sin hydratación</body></html>')
    ).toEqual([])
  })
})

describe('parseAnimeInfo (fixture HxH 2011 grabada del SSR)', () => {
  test('identidad: token, slug e ids externos (anilist 11061, mal 11061)', () => {
    const info = parseAnimeInfo(hxhHtml, HXH_TOKEN)
    expect(info.token).toBe(HXH_TOKEN)
    expect(info.slug).toBe('hunter-x-hunter-2011')
    expect(info.externalIds.anilist).toEqual(['11061'])
    expect(info.externalIds.mal).toEqual(['11061'])
  })

  test('disponibilidad: conteos raw 148 / sub 148 / dub 148', () => {
    const info = parseAnimeInfo(hxhHtml, HXH_TOKEN)
    expect(info.episodeCounts).toEqual({ raw: 148, sub: 148, dub: 148 })
  })

  test('títulos, formato y estado del SSR', () => {
    const info = parseAnimeInfo(hxhHtml, HXH_TOKEN)
    expect(info.titleRomaji).toBe('HUNTER×HUNTER (2011)')
    expect(info.titleEnglish).toBe('Hunter x Hunter (2011)')
    expect(info.titleNative).toBe('HUNTER×HUNTER (2011)')
    expect(info.format).toBe('TV')
    expect(info.status).toBe('FINISHED')
  })

  test('descripción presente y no vacía', () => {
    const info = parseAnimeInfo(hxhHtml, HXH_TOKEN)
    expect(typeof info.description).toBe('string')
    expect(info.description?.length ?? 0).toBeGreaterThan(0)
  })

  test('token ausente en la página → MiruroParseError (nunca resultado silencioso)', () => {
    const fakeToken = 'token-que-no-existe-en-la-pagina'
    try {
      parseAnimeInfo(hxhHtml, fakeToken)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(MiruroParseError)
      expect((error as Error).message).toContain(fakeToken)
    }
  })
})

describe('parseEpisodes (fixture HxH 2011 grabada del SSR)', () => {
  test('148 episodios tipados', () => {
    expect(parseEpisodes(hxhHtml)).toHaveLength(148)
  })

  test('episodio 1 con campos tipados y skip_times mapeados', () => {
    const episodes = parseEpisodes(hxhHtml)
    const first = episodes[0]
    expect(first?.episodeNumber).toBe(1)
    expect(first?.title).toBe('Departure x And x Friends')
    expect(first?.airedOn).toBe('2011-10-02')
    expect(first?.kind).toBe('regular')
    expect(first?.canonType).toBe('manga_canon')
    expect(first?.durationSeconds).toBe(1500)
    expect(first?.thumbnailUrl).toBe(
      'https://image.tmdb.org/t/p/original/7ppEotl1YMs1adTscDdMoLhQaQ3.jpg'
    )
    expect(first?.skipTimes).toEqual([
      { kind: 'op', startSeconds: 0, endSeconds: 81.1 },
      { kind: 'ed', startSeconds: 1321.01, endSeconds: 1401.16 },
    ])
  })

  test('la sinopsis mapea los escapes JS del payload a texto real', () => {
    const episodes = parseEpisodes(hxhHtml)
    const first = episodes[0]
    expect(first?.synopsis?.startsWith('The story begins')).toBe(true)
    expect(first?.synopsis).toContain("Gon's aunt")
  })

  test('episodio 148 (último de la temporada grabada)', () => {
    const episodes = parseEpisodes(hxhHtml)
    const last = episodes[episodes.length - 1]
    expect(last?.episodeNumber).toBe(148)
    expect(last?.title).toBe('Past x And x Future')
    expect(last?.airedOn).toBe('2014-09-24')
  })

  test('HTML sin chunk de episodios → MiruroParseError', () => {
    expect(() => parseEpisodes(bootstrapOnlyHtml)).toThrow(MiruroParseError)
  })
})

describe('parseAnimeInfo: variante inline-detail (fixture wanmei-shijie-7, ONA RELEASING)', () => {
  test('identidad desde data.detail: slug, anilist y conteos', () => {
    const info = parseAnimeInfo(wanmeiHtml, WANMEI_TOKEN)
    expect(info.token).toBe(WANMEI_TOKEN)
    expect(info.slug).toBe('wanmei-shijie-7')
    expect(info.externalIds.anilist).toEqual(['217628'])
    expect(info.episodeCounts).toEqual({ raw: 2, sub: null, dub: null })
  })

  test('formato y estado del detail', () => {
    const info = parseAnimeInfo(wanmeiHtml, WANMEI_TOKEN)
    expect(info.format).toBe('ONA')
    expect(info.status).toBe('RELEASING')
    expect(info.titleRomaji).toBe('Wanmei Shijie 7')
  })
})

describe('parseAnimeInfo: variante NOT_YET (fixture demvamps, SPECIAL sin episodios)', () => {
  test('identidad: slug, anilist 218039, mal 65170 y conteos null→null', () => {
    const info = parseAnimeInfo(demvampsHtml, DEMVAMPS_TOKEN)
    expect(info.token).toBe(DEMVAMPS_TOKEN)
    expect(info.slug).toBe('demvamps')
    expect(info.externalIds.anilist).toEqual(['218039'])
    expect(info.externalIds.mal).toEqual(['65170'])
    expect(info.episodeCounts).toEqual({ raw: null, sub: null, dub: null })
    expect(info.format).toBe('SPECIAL')
    expect(info.status).toBe('NOT_YET_RELEASED')
  })
})

describe('parseAnimeInfo: coexistencia detail+cluster (fixture tanuki, chunks uneval)', () => {
  test('el token aparece en detail inline Y en el cluster del chunk: sin ambigüedad', () => {
    const info = parseAnimeInfo(tanukiHtml, TANUKI_TOKEN)
    expect(info.token).toBe(TANUKI_TOKEN)
    expect(info.slug).toBe('tanuki-to-kitsune-tv')
    expect(info.externalIds.anilist).toEqual(['218011'])
    expect(info.format).toBe('TV_SHORT')
    expect(info.status).toBe('RELEASING')
    expect(info.episodeCounts).toEqual({ raw: 10, sub: null, dub: null })
  })
})

describe('parseEpisodes: variantes nuevas', () => {
  test('fixture tanuki (chunk de episodios en literal puro): 10 episodios tipados', () => {
    const episodes = parseEpisodes(tanukiHtml)
    expect(episodes).toHaveLength(10)
    expect(episodes[0]).toMatchObject({
      episodeNumber: 1,
      title: 'Episode 1',
      airedOn: '2026-10-03',
      durationSeconds: 120,
    })
  })

  test('fixture wanmei (sin chunk de episodios en el SSR) → MiruroParseError en voz alta', () => {
    expect(() => parseEpisodes(wanmeiHtml)).toThrow(MiruroParseError)
  })
})

describe('parseEpisodes sobre snippets escritos a mano (casos límite del literal)', () => {
  test('strings con comillas simples, escapes y números con punto inicial', () => {
    const episodes = parseEpisodes(episodesHtml)
    expect(episodes).toHaveLength(2)
    expect(episodes[0]).toEqual({
      episodeNumber: 1,
      absoluteNumber: null,
      airedSeasonNumber: null,
      kind: null,
      canonType: null,
      title: "It's Here",
      synopsis: "A 'quoted' word",
      thumbnailUrl: null,
      airedOn: null,
      durationSeconds: null,
      finaleType: null,
      skipTimes: [{ kind: 'op', startSeconds: 0.5, endSeconds: 12 }],
    })
  })

  test('campos nulos del payload se mapean a null y skip_times null a []', () => {
    const episodes = parseEpisodes(episodesHtml)
    const second = episodes[1]
    expect(second?.episodeNumber).toBe(2)
    expect(second?.title).toBeNull()
    expect(second?.skipTimes).toEqual([])
  })
})

describe('buildMiruroTitle', () => {
  test('mapea la identidad de la fixture al insert de miruro_title', () => {
    const info = parseAnimeInfo(hxhHtml, HXH_TOKEN)
    const now = new Date('2026-01-02T03:04:05.000Z')
    expect(buildMiruroTitle(info, 'miruro.tv', now)).toEqual({
      token: HXH_TOKEN,
      slug: 'hunter-x-hunter-2011',
      anilistId: 11061,
      malId: 11061,
      subCount: 148,
      dubCount: 148,
      domain: 'miruro.tv',
      fetchedAt: now,
    })
  })

  test('sub/dub null se mapean a 0 (sin episodios minteables de ese audio) y mal ausente a null', () => {
    const info = parseAnimeInfo(dublessHtml, 'tok-dubless')
    expect(info.episodeCounts).toEqual({ raw: 4, sub: null, dub: 2 })
    const insert = buildMiruroTitle(info, 'miruro.tv', new Date(0))
    expect(insert.anilistId).toBe(777)
    expect(insert.malId).toBeNull()
    expect(insert.subCount).toBe(0)
    expect(insert.dubCount).toBe(2)
    expect(insert.slug).toBe('dubless-anime')
  })

  test('sin anilist_id no hay identidad → MiruroParseError (el join es por anilist_id)', () => {
    const info = parseAnimeInfo(noAnilistHtml, 'tok-no-anilist')
    expect(() => buildMiruroTitle(info, 'miruro.tv')).toThrow(MiruroParseError)
  })
})
