/** Headline forms the reader missed. Short excerpts of the real feed texts. */
import { describe, expect, test } from 'bun:test'
import { extractFacts } from '../../src/libs/news/facts.js'

const read = (title: string, html = '', language = 'es') =>
  extractFacts({
    title,
    html,
    language,
    publishedAt: new Date('2026-12-27T16:00:00Z'),
  }) as Record<string, any>

describe('a Spanish headline', () => {
  test('names the work after "Anime de" and gives its date', () => {
    const facts = read(
      'Anime de Charisma presenta su video principal y fecha de estreno',
      'El anime de Charisma presentó el 27 de diciembre su video promocional principal y confirmó su estreno para el 7 de enero de 2027 en la red de TBS.'
    )
    expect(facts.eventWork).toBe('Charisma')
    expect(facts.events).toEqual(['premiere', 'trailer'])
    expect(facts.dated).toEqual(['premiere|2027-01-07|Charisma'])
  })

  test('never takes the date of a game for the premiere', () => {
    const facts = read(
      'Foo presenta su video principal y fecha de estreno',
      'El videojuego de Foo confirmó su estreno para el 7 de enero de 2027.'
    )
    expect(facts.dated).toBeUndefined()
  })

  test('reveals its cast and its theme song', () => {
    const facts = read(
      'Spirit Circle revela reparto y el tema de cierre de Anna Nagase'
    )
    expect(facts.eventWork).toBe('Spirit Circle')
    expect(facts.events).toEqual(['music', 'cast'])
  })

  test('of a list or a controversy still tells no event', () => {
    for (const title of [
      'Ranking: cinco anime isekai que rompen el molde del género',
      'Cinco anime de invierno poco valorados para redescubrir',
      'Las nueve joyas ocultas de 2026 que pasaron desapercibidas',
      'La lista de Doctor Doom que agita las teorías de Secret Wars',
      'Polémica en Nakayoshi por un marcapáginas del Artículo 14',
    ])
      expect(read(title).events, title).toBeUndefined()
  })
})

describe('a service named in the headline', () => {
  test('is the streaming the headline tells of', () => {
    const facts = read(
      'HIDIVE to Stream Historie Anime',
      'Anime debuts on January 8',
      'en'
    )
    expect(facts.events).toEqual(['stream'])
    expect(facts.streaming).toEqual(['HIDIVE|'])
  })

  test('keeps the region, and is not told twice', () => {
    const title = 'Crunchyroll to Stream Foo Anime Worldwide'
    expect(read(title, '', 'en').streaming).toEqual(['Crunchyroll|Worldwide'])
    expect(
      read(title, 'Crunchyroll will stream the anime worldwide.', 'en')
        .streaming
    ).toEqual(['Crunchyroll|worldwide'])
  })

  test('an event that streams its stages names no service', () => {
    const facts = read('Foo-Con 2027 to Stream 3 Stages Worldwide', '', 'en')
    expect(facts.streaming).toBeUndefined()
  })
})
