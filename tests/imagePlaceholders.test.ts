import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { processAnimeBanners } from '../src/processors/anilist.js'
import { processMalCharacters } from '../src/processors/malHtml.js'
import { processMalPeople } from '../src/processors/malPeople.js'
import { processMalPerson } from '../src/processors/malPerson.js'
import { addMissingCoversSql } from '../src/repositories/mal/mangaRefreshSql.js'
import {
  PROVIDER_PLACEHOLDER_SHA256,
  isProviderPlaceholder,
  isProviderPlaceholderBytes,
  isProviderPlaceholderUrl,
  isRealImageUrl,
} from '../src/shared/imagePlaceholders.js'
import { isRealMalImage } from '../src/shared/malCharactersHtml.js'
import type { ScrapingTask } from '../src/types/index.js'
import { isRealAnilistImage } from '../src/utils/anilistCast.js'

const MAL = 'https://cdn.myanimelist.net'
const AL = 'https://s4.anilist.co/file/anilistcdn'
const task = { payload: { animeId: 5 } } as unknown as ScrapingTask

// questionmark_23.gif de MAL (262 bytes): el hash de la lista debe reconocerlo.
const QUESTIONMARK_GIF = Buffer.from(
  'R0lGODlhFwAgAMQAAOLh4v38/fDw8evr7NrZ2/j3+OTj5fX19e7t7t3c3vPy8/r6+ufm59/e4Ono6tjX2f///wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACH5BAAAAAAALAAAAAAXACAAAAWDICSOZGmeaKqubKAMA1Kw5EA8OJ4ctJH/OMFqACzOUIEfQCDw5QwpxLOWI6Scj6MomUsBuqTFL1U4mEtfHJS2bfx47MItx2BDBMCBPTAP2iFSOARabGkPCH8ihgGJEIaNjmCJDgCVkJckCkKQCTqMf3g5m3ahOIh/fDmfqDALmK+wNCEAOw==',
  'base64'
)

describe('isProviderPlaceholderUrl (S1: reglas de URL)', () => {
  test.each([
    `${MAL}/images/questionmark_23.gif`,
    `${MAL}/images/questionmark_23.gif?s=abc123`,
    `${MAL}/r/42x62/images/questionmark_50.gif?s=abc`,
    'HTTPS://CDN.MYANIMELIST.NET/IMAGES/QUESTIONMARK_23.GIF',
    `${MAL}/images/qm_50.gif`,
    `${MAL}/images/na.gif`,
    `${MAL}/images/na_series.gif`,
    `${MAL}/img/sp/icon/apple-touch-icon-256.png`,
    `${MAL}/img/sp/icon/apple-touch-icon-256.png?x=1`,
    `${AL}/media/anime/cover/medium/default.jpg`,
    `${AL}/character/large/default.png`,
    `${AL}/staff/large/default.jpg?v=2`,
    // TheTVDB series icons (stored as clearlogo by mistake in production).
    'https://artworks.thetvdb.com/banners/series/293088/icons/62076342.jpg',
    'https://artworks.thetvdb.com/banners/series/293088/icons/62076342.jpg?x=1',
  ])('placeholder: %s', (url) => {
    expect(isProviderPlaceholderUrl(url)).toBe(true)
  })

  test.each([
    `${MAL}/images/characters/9/72533.jpg`,
    `${MAL}/images/voiceactors/1/54602.jpg?s=x`,
    `${MAL}/images/anime/1223/96541l.jpg`,
    `${AL}/character/large/b123-xyz.png`,
    `${AL}/media/anime/cover/large/bx1-abc.jpg`,
    // `default` dentro de un segmento o de un nombre real: no es el placeholder.
    `${AL}/character/default/b123-xyz.png`,
    `${AL}/character/large/my-default.jpg`,
    `${AL}/character/large/default.jpg.bak`,
    'https://example.com/anilistcdn/default.jpg',
    'https://example.com/images/questionmark_23.gif',
    'https://media.kitsu.app/anime/1/poster_image/abc.jpg',
    // Real TVDB clearlogos and a non-TVDB host with `/icons/` stay valid.
    'https://artworks.thetvdb.com/banners/v4/series/293088/clearlogo/6a1b2c3d4e5f6.png',
    'https://example.com/banners/series/1/icons/1.jpg',
  ])('real: %s', (url) => {
    expect(isProviderPlaceholderUrl(url)).toBe(false)
  })

  test('null, undefined y vacío no son placeholder (ni imagen real)', () => {
    expect(isProviderPlaceholderUrl(null)).toBe(false)
    expect(isProviderPlaceholderUrl(undefined)).toBe(false)
    expect(isRealImageUrl(null)).toBe(false)
    expect(isRealImageUrl('')).toBe(false)
    expect(isRealImageUrl(`${MAL}/images/characters/9/72533.jpg`)).toBe(true)
  })

  test('los helpers anteriores delegan en el detector (ahora más estrictos)', () => {
    expect(isRealMalImage(`${MAL}/images/questionmark_23.gif`)).toBe(false)
    expect(isRealMalImage(`${MAL}/img/sp/icon/apple-touch-icon-256.png`)).toBe(
      false
    )
    expect(isRealMalImage(`${MAL}/images/characters/9/72533.jpg`)).toBe(true)
    expect(isRealAnilistImage(`${AL}/character/large/default.jpg`)).toBe(false)
    expect(isRealAnilistImage(`${AL}/character/large/b1-abc.png`)).toBe(true)
  })
})

describe('isProviderPlaceholderBytes (S1: hashes)', () => {
  test('reconoce el interrogante de MAL por sha256', () => {
    expect(isProviderPlaceholderBytes(QUESTIONMARK_GIF)).toBe(true)
    expect(
      isProviderPlaceholder('https://cdn.example/x.gif', QUESTIONMARK_GIF)
    ).toBe(true)
  })

  test('bytes reales o vacíos no coinciden', () => {
    expect(isProviderPlaceholderBytes(Buffer.from('retrato real'))).toBe(false)
    expect(isProviderPlaceholderBytes(new Uint8Array())).toBe(false)
    expect(isProviderPlaceholder(`${MAL}/images/characters/9/72533.jpg`)).toBe(
      false
    )
  })

  test('la lista trae MAL, AniList y Kitsu con hashes sha256 completos', () => {
    for (const hash of PROVIDER_PLACEHOLDER_SHA256.keys()) {
      expect(hash).toMatch(/^[0-9a-f]{64}$/)
    }
    const labels = [...PROVIDER_PLACEHOLDER_SHA256.values()].join(' ')
    expect(labels).toContain('mal questionmark')
    expect(labels).toContain('apple-touch-icon')
    expect(labels).toContain('anilist')
    expect(labels).toContain('kitsu')
  })
})

describe('escrituras: el placeholder se filtra antes de insertar', () => {
  test('processMalPeople: el logo del sitio no genera fila de staff_media', () => {
    const html = `<meta property="og:image" content="${MAL}/img/sp/icon/apple-touch-icon-256.png">`
    expect(processMalPeople({ html, staffId: 9 }, task)).toEqual({
      staffMedia: [],
    })
  })

  test('processMalPeople: una foto real sigue guardándose', () => {
    const html = `<meta property="og:image" content="${MAL}/images/voiceactors/1/54602.jpg">`
    expect(
      processMalPeople({ html, staffId: 9 }, task).staffMedia
    ).toHaveLength(1)
  })

  test('processMalPerson: imageUrl null si es el interrogante, intacta si es real', () => {
    const person = (imageUrl: string | null) =>
      processMalPerson(
        {
          kind: 'character',
          person: {
            id: 1,
            name: 'X',
            givenName: null,
            familyName: null,
            nativeName: null,
            alternativeNames: [],
            about: null,
            imageUrl,
            birthday: null,
            deathDate: null,
          },
        } as never,
        task
      ).imageUrl
    expect(person(`${MAL}/images/questionmark_23.gif`)).toBeNull()
    expect(person(`${MAL}/images/characters/9/72533.jpg`)).toBe(
      `${MAL}/images/characters/9/72533.jpg`
    )
  })

  test('processAnimeBanners: cover default.jpg de AniList no entra; banner real sí', () => {
    const out = processAnimeBanners(
      {
        data: {
          Media: {
            id: 1,
            idMal: 5,
            bannerImage: `${AL}/media/anime/banner/b1-real.jpg`,
            coverImage: {
              extraLarge: `${AL}/media/anime/cover/large/default.jpg`,
            },
          },
        },
      } as never,
      task
    )
    expect(out.animeMedias.map((m) => m.mediaType)).toEqual(['banner'])
  })

  test('processMalCharacters (ficha HTML): el interrogante no se guarda, el retrato real sí', () => {
    const row = (id: number, img: string) => `<tr>
      <td class="ac"><div class="picSurround"><a href="https://myanimelist.net/character/${id}/A"><img data-src="${img}" /></a></div></td>
      <td><h3 class="h3_characters_voice_actors"><a href="https://myanimelist.net/character/${id}/A">A${id}</a></h3><div><small>Main</small></div></td>
    </tr>`
    const html = `<html><body><table>
      ${row(11, `${MAL}/r/42x62/images/questionmark_23.gif?s=q`)}
      ${row(12, `${MAL}/r/42x62/images/characters/9/72533.jpg?s=x`)}
    </table></body></html>`
    const out = processMalCharacters({ html, animeId: 5 }, task)
    expect(out.characterMedia.map((m) => m.entityId)).toEqual([12])
  })

  test('addMissingCoversSql: la portada placeholder no llega a los parámetros', () => {
    const dialect = new PgDialect()
    const q = dialect.sqlToQuery(
      addMissingCoversSql([
        {
          mangaId: 1,
          mediaType: 'cover',
          src: `${MAL}/images/na.gif`,
          size: 'large',
        },
        {
          mangaId: 1,
          mediaType: 'cover',
          src: `${MAL}/images/manga/1/1.jpg`,
          size: 'medium',
        },
      ])
    )
    expect(q.params).toEqual([
      1,
      'cover',
      `${MAL}/images/manga/1/1.jpg`,
      'medium',
    ])
  })

  test('addMissingCoversSql: solo placeholders → sentencia vacía sin VALUES', () => {
    const q = new PgDialect().sqlToQuery(
      addMissingCoversSql([
        {
          mangaId: 1,
          mediaType: 'cover',
          src: `${MAL}/images/na.gif`,
          size: 'large',
        },
      ])
    )
    expect(q.sql).not.toContain('manga_media')
    expect(q.params).toEqual([])
  })
})
