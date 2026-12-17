import { describe, expect, test } from 'bun:test'
import { DeezerPreviewProvider } from '../../src/libs/music-providers/deezer-preview-provider.js'
import { ItunesPreviewProvider } from '../../src/libs/music-providers/itunes-preview-provider.js'
import {
  cleanTitle,
  kanaKey,
  nativeTitle,
  romajiToHiragana,
} from '../../src/libs/music-providers/title-normalize.js'
import { fakeFetch, json } from './fake-fetch.js'
import { lookup } from './fixtures.js'

const yoasobi = lookup({
  title: 'Yuusha',
  artists: ['YOASOBI'],
  durationMs: 200_000,
})

const track = (title: string, artist: string, duration: number, id = 1) => ({
  id,
  title,
  preview: `https://cdn.deezer/${id}.mp3`,
  artist: { id: 77, name: artist },
  album: { cover_medium: 'https://img.deezer/a.jpg' },
  duration,
})

describe('normalization', () => {
  test('cleanTitle strips feat, TV size, version suffixes and punctuation', () => {
    expect(cleanTitle('Tank! (feat. Someone)')).toBe('tank')
    expect(cleanTitle('Gurenge - TV Size')).toBe('gurenge')
    expect(cleanTitle('Gurenge TV ver.')).toBe('gurenge')
    expect(cleanTitle('Unravel feat. Ling Tosite Sigure')).toBe('unravel')
    expect(cleanTitle('ＳＰＥＣＩＡＬ！！')).toBe('special')
    expect(cleanTitle('Idol - Full Version')).toBe('idol')
  })

  test('nativeTitle reads the bracketed original script', () => {
    expect(nativeTitle('Yasashii Suisei (優しい彗星)')).toBe('優しい彗星')
    expect(nativeTitle('紅蓮華')).toBe('紅蓮華')
    expect(nativeTitle('Tank!')).toBeUndefined()
  })

  test('romaji and kana compare through the same key', () => {
    expect(romajiToHiragana('yuusha')).toBe('ゆうしゃ')
    expect(romajiToHiragana('kappa')).toBe('かっぱ')
    expect(kanaKey('ゆうしゃ')).toBe(kanaKey('ユウシャ'))
    expect(kanaKey(romajiToHiragana('gurenge'))).toBe(kanaKey('グレンゲ'))
  })
})

describe('deezer fallbacks', () => {
  test('YOASOBI "Yuusha" matches the kanji track through artist top by duration', async () => {
    const f = fakeFetch([
      [/search\/artist/, () => json({ data: [{ id: 77, name: 'YOASOBI' }] })],
      [
        /artist\/77\/top/,
        () =>
          json({
            data: [
              track('アイドル', 'YOASOBI', 213, 11),
              track('勇者', 'YOASOBI', 201, 12),
              track('怪物', 'YOASOBI', 206, 13),
            ],
          }),
      ],
      [/api\.deezer\.com\/search/, () => json({ data: [] })],
    ])
    const out = await new DeezerPreviewProvider({
      fetch: f.fetch,
    }).resolvePreview(yoasobi)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({
      provider: 'deezer',
      trackName: '勇者',
      previewUrl: 'https://cdn.deezer/12.mp3',
    })
  })

  test('native title in brackets is searched and matched', async () => {
    const f = fakeFetch([
      [
        /search\?.*q=%E5%84%AA/,
        () => json({ data: [track('優しい彗星', 'YOASOBI', 215)] }),
      ],
      [/api\.deezer\.com\/search/, () => json({ data: [] })],
    ])
    const out = await new DeezerPreviewProvider({
      fetch: f.fetch,
    }).resolvePreview(
      lookup({ title: 'Yasashii Suisei (優しい彗星)', artists: ['YOASOBI'] })
    )
    expect(out[0]?.trackName).toBe('優しい彗星')
  })

  test('kana track name matches a romaji title', async () => {
    const f = fakeFetch([
      [
        /api\.deezer\.com\/search/,
        () => json({ data: [track('ゆうしゃ', 'YOASOBI', 200)] }),
      ],
    ])
    const out = await new DeezerPreviewProvider({
      fetch: f.fetch,
    }).resolvePreview(lookup({ title: 'Yuusha', artists: ['YOASOBI'] }))
    expect(out[0]?.trackName).toBe('ゆうしゃ')
  })

  test('negative: a different song with a different length never matches', async () => {
    const f = fakeFetch([
      [/search\/artist/, () => json({ data: [{ id: 77, name: 'YOASOBI' }] })],
      [
        /artist\/77\/top/,
        () =>
          json({
            data: [
              track('アイドル', 'YOASOBI', 213, 11),
              track('怪物', 'YOASOBI', 160, 13),
            ],
          }),
      ],
      [
        /api\.deezer\.com\/search/,
        () => json({ data: [track('Yuusha Raideen', 'Other Band', 120)] }),
      ],
    ])
    const out = await new DeezerPreviewProvider({
      fetch: f.fetch,
    }).resolvePreview(yoasobi)
    expect(out).toEqual([])
  })

  test('negative: same title by an unrelated artist or a cover never matches', async () => {
    const f = fakeFetch([
      [
        /api\.deezer\.com\/search/,
        () =>
          json({
            data: [
              track('Yuusha', 'ShiroNeko', 200, 21),
              track(
                'Yuusha (Cover) [Originally Performed by YOASOBI]',
                'YOASOBI',
                200,
                22
              ),
            ],
          }),
      ],
    ])
    expect(
      await new DeezerPreviewProvider({ fetch: f.fetch }).resolvePreview(
        lookup({ title: 'Yuusha', artists: ['YOASOBI'] })
      )
    ).toEqual([])
  })

  test('negative: two tracks inside the duration window are ambiguous', async () => {
    const f = fakeFetch([
      [/search\/artist/, () => json({ data: [{ id: 77, name: 'YOASOBI' }] })],
      [
        /artist\/77\/top/,
        () =>
          json({
            data: [
              track('アイドル', 'YOASOBI', 199, 11),
              track('怪物', 'YOASOBI', 201, 13),
            ],
          }),
      ],
      [/api\.deezer\.com\/search/, () => json({ data: [] })],
    ])
    expect(
      await new DeezerPreviewProvider({ fetch: f.fetch }).resolvePreview(
        yoasobi
      )
    ).toEqual([])
  })

  test('never rejects when only the fallback request fails', async () => {
    const f = fakeFetch([
      [/search\/artist/, () => json({}, 500)],
      [/api\.deezer\.com\/search/, () => json({ data: [] })],
    ])
    expect(
      await new DeezerPreviewProvider({ fetch: f.fetch }).resolvePreview(
        yoasobi
      )
    ).toEqual([])
  })
})

describe('itunes fallbacks', () => {
  test('artist-first query finds a TV-size suffixed hit', async () => {
    const f = fakeFetch([
      [
        /itunes\.apple\.com\/search\?term=Seatbelts/,
        () =>
          json({
            results: [
              {
                trackName: 'Tank! - TV Size',
                artistName: 'Seatbelts',
                previewUrl: 'https://audio.itunes/t.m4a',
              },
            ],
          }),
      ],
      [/itunes\.apple\.com/, () => json({ results: [] })],
    ])
    const out = await new ItunesPreviewProvider({
      fetch: f.fetch,
    }).resolvePreview(lookup({ artists: ['Seatbelts'] }))
    expect(out[0]?.previewUrl).toBe('https://audio.itunes/t.m4a')
  })
})
