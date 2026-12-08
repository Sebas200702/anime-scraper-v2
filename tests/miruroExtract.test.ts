import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { MiruroParseError } from '../src/libs/miruro/miruro-error.js'
import { extractChunks } from '../src/libs/miruro/miruro-extract.js'
import { parseAnimeInfo, parseEpisodes } from '../src/libs/miruro/miruro-info.js'
import { buildMiruroTitle } from '../src/libs/miruro/miruro-title.js'

const HXH_TOKEN = 'oUHRYVJC-4brxzF2RsryjfhQOzTG7xG0'
const hxhHtml = readFileSync(
  new URL('./fixtures/miruro/hxh-2011-info.html', import.meta.url),
  'utf-8',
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
  String.raw`[[{anime:{id:'tok-no-anilist',external_ids:{animeschedule:['s']},title:{romaji:'X'},episode_counts:{raw:1,sub:1,dub:1}}}]]`,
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
    const html = chunkScript(1, '(globalThis.__miruroPoisonProbe = true, {ok:1})')
    expect(() => extractChunks(html)).toThrow(MiruroParseError)
    expect(
      (globalThis as Record<string, unknown>).__miruroPoisonProbe,
    ).toBeUndefined()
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
      'https://image.tmdb.org/t/p/original/7ppEotl1YMs1adTscDdMoLhQaQ3.jpg',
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
