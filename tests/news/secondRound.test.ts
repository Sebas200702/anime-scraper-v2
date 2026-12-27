/** Second round of real drafts: what the source never said. Short excerpts. */
import { describe, expect, test } from 'bun:test'
import { extractFacts } from '../../src/libs/news/facts.js'

const read = (title: string, html = '', language = 'en') =>
  extractFacts({
    title,
    html,
    language,
    publishedAt: new Date('2026-12-26T16:00:00Z'),
  }) as Record<string, any>
const p = (...lines: string[]) => lines.map((l) => `<p>${l}</p>`).join('')
const all = (facts: Record<string, any>) => JSON.stringify(facts)

describe('a person of a trailer story', () => {
  const title =
    'Detective Conan Movie 30 Teaser Features Late Ran Voice Actress Wakana Yamazaki'

  test('who died never joins, and is named as such', () => {
    const facts = read(
      title,
      p(
        'The first teaser for the 30th Detective Conan movie features the voice of Wakana Yamazaki as Ran Mori.',
        'Yamazaki, who played the character for decades, died on April 18.',
        'Akemi Okamura, who took over the role of Ran in the TV anime, will voice her in the movie, with Minami Takayama as Conan and Kappei Yamaguchi as Shinichi.'
      )
    )
    expect(facts.eventMedium).toBe('film')
    expect(facts.cast).toBeUndefined()
    expect(facts.deceased).toEqual(['Wakana Yamazaki'])
    expect(all({ ...facts, deceased: null })).not.toContain('Yamazaki')
  })

  test('is told by the feed alone too', () => {
    const facts = read(
      title,
      'Detective Conan’s 30th movie teaser features the voice of the late Wakana Yamazaki as Ran.'
    )
    expect(facts.cast).toBeUndefined()
    expect(facts.deceased).toEqual(['Wakana Yamazaki'])
  })

  test('is no new cast without a word that says so', () => {
    const featured = read(
      'Foo Bar Trailer Features Emi Oka',
      'The trailer features the voice of Emi Oka as Vera.'
    )
    expect(featured.cast).toBeUndefined()
    expect(featured.unknown).toEqual(['cast|Vera: Emi Oka'])
    const joined = read(
      'Foo Bar Season 2 Announced',
      'Emi Oka joins the cast as Vera.'
    )
    expect(joined.cast).toEqual(['Vera: Emi Oka'])
    const replaced = read(
      'Foo Bar Season 2 Announced',
      'Emi Oka replaces Ana Ruiz as Vera.'
    )
    expect(replaced.cast).toEqual(['Vera: Emi Oka'])
  })
})

describe('a person who died', () => {
  test('is found in every wording', () => {
    for (const text of [
      'The anime is directed by the late Tatsuo Sato, as his final work.',
      'Tatsuo Sato is directing the anime. Sato passed away in May.',
      'Tatsuo Sato is directing the anime. The film is in memory of Tatsuo Sato.',
      'Tatsuo Sato is directing the anime. It is a posthumous credit for Tatsuo Sato.',
      'Tatsuo Sato is directing the anime. The deceased Tatsuo Sato drew it all.',
    ])
      expect(read('Foo Bar Trailer Revealed', text).deceased, text).toEqual([
        'Tatsuo Sato',
      ])
  })

  test('is not a date, a time slot or the next name', () => {
    for (const text of [
      'Emi Oka joins the cast as Vera. The anime premieres in late April with Emi Oka.',
      'The late-night anime stars Emi Oka as Vera.',
      'Emi Oka stars as Vera, a girl whose brother Rolf Abe died in the war.',
    ])
      expect(read('Foo Bar Trailer Revealed', text).deceased, text).toBe(
        undefined
      )
  })
})

describe('credits', () => {
  test('a job in a cast list is staff, and a company is nobody', () => {
    const facts = read(
      'Foo Bar Anime Reveals First Trailer, Cast',
      p(
        'The cast members are:',
        'Theo: Rikuya Yasuda',
        'Color Key Artist: Akiko Shibata',
        'Compositing Director of Photography: Shinya Kanetake',
        'Editing: Mutsumi Takemiya',
        'Sound Effects: Toshiya Wada',
        'Music Production: Nichion',
        'Sound Production: Studio Mausu',
        'Commander Chiba: Tomokazu Sugita'
      )
    )
    expect(facts.cast).toEqual([
      'Theo: Rikuya Yasuda',
      'Commander Chiba: Tomokazu Sugita',
    ])
    expect(all(facts)).toContain('staff|Color Key Artist: Akiko Shibata')
    expect(all(facts)).not.toContain('Nichion')
    expect(all(facts)).not.toContain('Mausu')
  })

  test('the studio a page mentions is not what "more staff" tells', () => {
    const facts = read(
      "The Demons Anime's Teaser Unveils More Staff",
      'Takuya Asaoka is directing the anime at TNK.'
    )
    expect(facts.studio).toBeUndefined()
    expect(facts.unknown).toContain('studio|TNK')
  })

  test('"additional members include" is the standing list', () => {
    const facts = read(
      'Firefly Wedding Anime Gets 2nd Season in 2027',
      'Additional cast members include Kent Ito as Kotaro Ogawa and Kenjiro Tsuda as Mitsueda.'
    )
    expect(facts.cast).toBeUndefined()
  })
})

describe('a song', () => {
  test('is performed by the person, not the character', () => {
    const facts = read(
      'Spirit Circle TV Anime Unveils Ending Theme Song Artist',
      'Kouko Ishigami\'s voice actress Anna Nagase performs the ending theme song "Koko ga Donna Sekai demo."'
    )
    expect(facts.songs).toEqual(['Anna Nagase|Koko ga Donna Sekai demo|ending'])
    expect(
      all(
        read(
          'Foo Bar Anime Unveils Theme Song',
          'Saori Hayami as Yachiyo performs the theme song "Ex-Otogibanashi."'
        )
      )
    ).toContain('Saori Hayami|Ex-Otogibanashi')
  })

  test('is not performed by who wrote it', () => {
    const facts = read(
      'Foo Bar Anime Unveils Opening Theme Song',
      'Japanese group Girls Archives perform the opening theme song "ZendaiMimon," which was written and composed for the series by vocaloid producer 40mP.'
    )
    expect(facts.songs).toEqual(['Girls Archives|ZendaiMimon|opening'])
  })
})

describe('names of the headline', () => {
  test('an episode or a podcast that "estrena" is no premiere', () => {
    const facts = read(
      'JROCK ONSEN estrena su episodio 40 sobre etiqueta en conciertos',
      '',
      'es'
    )
    expect(facts.events ?? []).toEqual([])
  })

  test('"17 More Titles" is not in the work licensed', () => {
    expect(
      read(
        'Seven Seas Licenses A Big Rabbit Has Taken a Liking to Me?! Manga, 17 More Titles'
      ).eventWork
    ).toBe('A Big Rabbit Has Taken a Liking to Me?!')
  })

  test("a designer's earlier work is no other name of the spin-off", () => {
    const facts = read(
      "Cosmic Princess Kaguya! Film's Spinoff Manga Gets Anime",
      'Hechima (The Idolmaster Gakuen) designed the characters.'
    )
    expect(facts.eventAliases).toBeUndefined()
  })
})
