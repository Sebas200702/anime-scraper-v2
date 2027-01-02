/** Near misses: the same words about two different news. */
import { describe, expect, test } from 'bun:test'
import { pair, read, score } from './actSignals.js'

describe('news: other news stays apart', () => {
  test.each<[string, string, string]>([
    [
      '188/190 two marriages',
      'Voice Actor Junya Enoki Announces Marriage',
      'Voice Actress Lynn Announces Marriage',
    ],
    [
      '190/194 two marriages',
      'Voice Actress Lynn Announces Marriage',
      'Voice Actress Maki Kawase Announces Marriage',
    ],
    [
      '115/196 same film, another week',
      'The Apothecary Diaries Anime Film Drops to #3, Chiikawa Anime Film Stays at #4',
      'The Apothecary Diaries Anime Film Stays at #3, Godzilla Minus Zero Drops to #7',
    ],
    [
      '124/129 same work, other news',
      'The Apothecary Diaries Movie Tops 2.8 Billion Yen in 17 Days in Japan',
      "The Apothecary Diaries Cover Prompts CanCam's First-Ever Reprint for an Anime or Manga Collaboration",
    ],
    [
      '140/195 opening day and total',
      'Comiket 109 Draws 140,000 Visitors on Opening Day, Returns to Three-Day Format',
      'Comiket 109 Draws 410,000 Attendees Across 3 Days',
    ],
    [
      '104/110 one platform, two titles',
      "Oceanveil Streams 'In a World Full of Zombies I'm the Only One Who Doesn't Get Attacked' Anime",
      'OceanVeil Streams Flip Flappers Anime From January 1',
    ],
    [
      '108/149 one platform, two titles',
      'HIDIVE to Exclusively Stream Tsugumi Project Starting January 7',
      'HIDIVE to Stream Uncensored Version of MURCIÉLAGO Anime in January',
    ],
    [
      '105/99 cast and broadcast',
      '\'Psyren\' Announces Additional Cast, "Kagetora Dakkan-hen" Airs in Winter 2027',
      'Psyren Anime Returns March 28, 2027 With Three New Episodes',
    ],
    [
      '106/144 one author, unnamed title: unsure',
      "'Gals!' Creator Mihona Fujii Begins New Manga in January 2027",
      'Mihona Fujii Launches New Pappara-legal! Romantic Comedy Manga',
    ],
    [
      'namesakes',
      'Voice Actor Ren Aoba Marries',
      'Voice Actress Mio Aoba Marries',
    ],
    [
      'two lengths of hiatus',
      'Tin Harbor Manga Goes on 2-Month Hiatus',
      'Tin Harbor Manga Goes on 6-Month Hiatus',
    ],
    [
      'hiatus and return',
      'Band Glass Owls Announces Hiatus',
      'Glass Owls Band Returns From Hiatus',
    ],
    [
      'two seasons of a final arc',
      'Tin Harbor Season 2 Enters Final Arc',
      'Tin Harbor Season 3 Enters Final Arc',
    ],
    [
      'two days',
      'Tin Harbor Anime Returns April 4',
      'Tin Harbor Anime Delays Episode 5 to April 11',
    ],
    [
      'two removals by one company',
      'Toei Removes Copper Moon Fan Game From Steam',
      'Toei Removes Copper Moon Soundtrack From Spotify',
    ],
    [
      'stream and its trailer',
      "HIDIVE Streams Copper Moon Anime's Trailer",
      'HIDIVE to Stream Copper Moon Anime',
    ],
    [
      'two episodes',
      "Tin Harbor New Episode 'Winter Crow' in Production",
      'Tin Harbor Announces New Summer Crow Episode',
    ],
    [
      'same band, other news',
      'Glass Owls Announces Hiatus',
      'Glass Owls Announces New Album',
    ],
    [
      'one magazine, two hiatuses',
      'Weekly Tide Announces Hiatus of Paper Falcon',
      'Weekly Tide Announces Hiatus of Copper Moon',
    ],
    [
      'one magazine, two final arcs',
      'Weekly Tide Announces Final Arc for Paper Falcon',
      'Weekly Tide Announces Final Arc for Copper Moon',
    ],
    [
      'one company, two new games',
      'Bright Fern Announces New Game for Switch',
      'Bright Fern Reveals New Game About Cats',
    ],
    [
      'one company, two removals of a three-word work',
      'Toei Removes Paper Falcon Night Fan Game From Steam',
      'Toei Removes Paper Falcon Night Soundtrack From Spotify',
    ],
    [
      'manga and anime, unlike headlines',
      'Tin Harbor Manga Goes on Hiatus',
      'Tin Harbor Anime Staff Announces Hiatus',
    ],
    [
      'marriage of a namesake actor',
      'Singer Ren Aoba Marries Model',
      'Actor Ken Aoba Gets Married',
    ],
  ])('%s', (_, a, b) => {
    expect(pair(a, b)).toBe(0)
  })

  test.each<[string, string, string]>([
    [
      'a surname apart',
      'Actress Nao Hiragi Announces Marriage',
      'Actress Mei Hiragi Announces Marriage',
    ],
    [
      'manga and anime, like headlines',
      'Tin Harbor Manga Goes on Hiatus',
      'Tin Harbor Anime Goes on Hiatus',
    ],
  ])('an act about two subjects beats likeness: %s', (_, a, b) => {
    expect(pair(a, b)).toBe(0)
  })

  test('two confirmed works are not joined by an act', () => {
    const a = read('ann', 'Tin Harbor Manga Goes on Hiatus', 'other', [
      'manga:1',
    ])
    const b = read('mal', 'Tin Harbor Manga Goes on Hiatus Again', 'other', [
      'manga:2',
    ])
    expect(score(a, b)).toBe(0)
  })
})
