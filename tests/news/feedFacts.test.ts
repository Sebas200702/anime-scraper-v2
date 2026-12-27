/** Facts of a feed's description. Short excerpts of the real feed texts. */
import { describe, expect, test } from 'bun:test'
import { newsFeed } from '../../src/libs/news/feeds.js'
import { processNewsFeed } from '../../src/processors/news.js'
import type { ScrapingTask } from '../../src/types/index.js'

const read = (title: string, html: string, day = '2026-12-27') => {
  const entry = {
    url: 'https://myanimelist.net/news/1',
    title,
    html,
    publishedAt: new Date(`${day}T16:00:00Z`),
    refs: [],
    enriched: false,
  }
  const raw = { feed: newsFeed('mal')!, entries: [entry], state: {} }
  const result = processNewsFeed(raw, { id: 1 } as ScrapingTask)
  return result!.items[0]!.facts as Record<string, any>
}

const FISH =
  'Nigashita Sakana wa Ookikatta ga Tsuriageta Sakana ga Ookisugita Ken'
const DEATH = 'Shibou Yuugi de Meshi wo Kuu.'

describe('a series that ends with a volume', () => {
  const fish = read(
    `Light Novel '${FISH}' Concludes with 8th Volume`,
    `The official X account for author Mayo Momoyo announced on Thursday that the ${FISH} (Always a Catch!) light novel series will end with its eighth volume, scheduled to be released on January 7. Momoyo originally penned the fantasy romance series as a short story on the Shousetsuka ni Narou website in October 2020, before launching a sequel series in December 2020. Square Enix began publishing the light novel under their SQEX Novel impr...`
  )

  test('keeps the last volume apart from a released one', () => {
    expect(fish.events).toEqual(['ending'])
    expect(fish.eventPart).toBeUndefined()
    expect(fish.about).toContain('lastVolume|8')
  })

  test('gives the release its year and its volume', () => {
    expect(fish.dated).toEqual([`release|2027-01-07|${FISH} volume 8`])
  })

  test('reads who, where and since when', () => {
    expect(fish.announcedBy).toBe('the official X account of Mayo Momoyo')
    expect(fish.about).toEqual(
      expect.arrayContaining([
        'author|Mayo Momoyo',
        'website|Shousetsuka ni Narou',
        'started|2020-10',
        'publisher|Square Enix',
        'imprint|SQEX Novel',
      ])
    )
  })

  test('reads the novel, not its manga adaptation', () => {
    const facts = read(
      `Light Novel '${DEATH}' Concludes with 11th Volume`,
      `Yuushi Ukai&#039;s ${DEATH} (Playing Death Games to Put Food on the Table) light novel ended its main story with 11th volume on Friday. Ukai began penning the action suspense novel under the MF Bunko J imprint with illustrations by Necometal in November 2022. Kadokawa published the tenth volume on June 25. Monthly Comp Ace began serializing a manga adaptation by Banzai Kotobuki Daienkai in April 2023. Kadokawa released the sixth volume on July 23. Yen Press licensed the ligh...`,
      '2026-12-25'
    )
    expect(facts.about.toSorted()).toEqual([
      'author|Yuushi Ukai',
      'ends|main story',
      'illustrator|Necometal',
      'imprint|MF Bunko J',
      'lastVolume|11',
      'publisher|Kadokawa',
      'started|2022-11',
    ])
    expect(JSON.stringify(facts)).not.toContain('Banzai')
  })

  test('a released volume ends nothing', () => {
    const facts = read(
      "'Foo Bar' Manga Gets New Trailer for 8th Volume",
      'The eighth volume of the Foo Bar manga will be released on January 7.'
    )
    expect(JSON.stringify(facts)).not.toContain('lastVolume')
  })

  test('reads a last chapter and its date', () => {
    const facts = read(
      "Manga 'Shikanoko Nokonoko Koshitantan' Ends in Next Chapter",
      'The official X account for the manga author Oshioshio announced on Wednesday that the Shikanoko Nokonoko Koshitantan (My Deer Friend Nokotan) manga will end with its next chapter. The 64th and final chapter is scheduled to be released on Magazine Pocket app and web service on January 20, 2027. In their statement, Oshioshio planned to end the manga with its 10th volume, with memories to follow.',
      '2026-12-23'
    )
    expect(facts.about).toEqual(
      expect.arrayContaining([
        'author|Oshioshio',
        'lastChapter|64',
        'lastVolume|10',
      ])
    )
    expect(facts.dated).toEqual([
      'release|2027-01-20|Shikanoko Nokonoko Koshitantan chapter 64',
    ])
  })

  test('reads the magazine of a manga that ended', () => {
    const facts = read(
      "Manga 'Ninja to Koroshiya no Futarigurashi' Concludes Serialization",
      'The February 2027 issue of monthly Comic Dengeki Daioh &quot;g&quot; magazine published the 60th and final chapter of Hundred Burger&#039;s Ninja to Koroshiya no Futarigurashi (A Ninja and an Assassin Under One Roof) manga on Friday. Hundred Burger began drawing the slice of life comedy manga in Comic Dengeki Daioh &quot;g&quot; magazine in February 2021. Kadokawa published the sixth volume in December 2025, with the seventh volume scheduled fo...',
      '2026-12-24'
    )
    expect(facts.about.toSorted()).toEqual([
      'author|Hundred Burger',
      'lastChapter|60',
      'magazine|Comic Dengeki Daioh "g"',
      'publisher|Kadokawa',
      'started|2021-02',
    ])
  })
})

test('a new novel is not the earlier work of its author', () => {
  const name =
    'Maigo-senpai to Isekai de Shitai Koto: Isekai Tansaku-bu Katsudou Kiroku'
  const facts = read(
    "'Hataraku Maou-sama!' Author Begins New Light Novel",
    `Publishing company Kadokawa announced on November 5 that Satoshi Wagahara, author of the Hataraku Maou-sama! (The Devil Is a Part-Timer!) light novel, will launch a new light novel titled ${name}, with illustration by Mashiro Kta. The first volume will publish under the Dengeki Bunko imprint on January 8, 2027. Wagahara originally began penning the Hataraku Maou-sama! (The Devil Is a Part-Timer!) light novel as a novel submission in 2010.`
  )
  expect(facts.eventName).toBe(name)
  expect(facts.about.toSorted()).toEqual([
    'authorOf|Hataraku Maou-sama!',
    'author|Satoshi Wagahara',
    'illustrator|Mashiro Kta',
    'imprint|Dengeki Bunko',
    'publisher|Kadokawa',
  ])
  expect(facts.dated).toEqual([`release|2027-01-08|${name} volume 1`])
})

describe('credits written in one line', () => {
  test('reads the cast, without the works in brackets or a cut name', () => {
    const facts = read(
      "'Kidou Senshi Gundam RG: XARX-ZERO' Reveals Additional Cast, Second Promo",
      'The Gunchan livestream event revealed additional cast and second promotional video for the Kidou Senshi Gundam RG: XARX-ZERO television anime on Saturday. The anime is scheduled to premiere on Fuji TV network in April 2027. Cast Axel Chakil: Yuuichi Nakamura (Koukaku Kidoutai (TV)) Lily Frendly: Ayane Sakura (Gnosia) Thea Relativ: Yui Ishi...',
      '2026-12-26'
    )
    expect(facts.cast).toEqual([
      'Axel Chakil: Yuuichi Nakamura',
      'Lily Frendly: Ayane Sakura',
    ])
    expect(facts.about).toContain('channel|Fuji TV')
  })

  test('reads the staff with every role', () => {
    const facts = read(
      "'Odoru Sennen Kazoku' Reveals Additional Staff, First Promo, Spring 2027 Premiere",
      'The official website for the television anime adaptation of Akira Kazugai&#039;s Odoru Sennen Kazoku (Millennium Family) manga revealed additional staff and first promotional video on Sunday. The anime will premiere on 28 TBS-affiliated stations and BS11 in April 2027. Staff Color Design: Akiko Shibata (Choujun! Choujou-senpai) Art Director: Norifumi Nakamura (Ame to Kimi to) Director of Photography: Shinya Kanetake (Mizu Zokusei no Mahoutsukai) Sound Dire...'
    )
    expect(facts.staff).toEqual([
      'Color Design: Akiko Shibata',
      'Art Director: Norifumi Nakamura',
      'Director of Photography: Shinya Kanetake',
    ])
    expect(facts.about).toEqual(
      expect.arrayContaining(['author|Akira Kazugai', 'channel|BS11'])
    )
  })

  test('pairs two actors with their roles', () => {
    const facts = read(
      "'Ao no Hako' Season 3 Announced",
      'The 12th and final episode of Ao no Hako Season 2 (Blue Box Season 2) ended with an announcement of a third season on Sunday. Voice actors Yuusuke Kobayashi (Tetsunabe no Jan!) and Konomi Kohara (Awajima Hyakkei) are joining the cast as Haruto Yusa and Akari Hyodo, respectively.'
    )
    expect(facts.cast).toEqual([
      'Haruto Yusa: Yuusuke Kobayashi',
      'Akari Hyodo: Konomi Kohara',
    ])
  })

  test('names a pair the feed cuts before its roles', () => {
    const facts = read(
      "Additional Cast Pair for 'Isekai Munchkin' Announced",
      'The official website for the television anime adaptation of Yuu Shimizu and Makoto Aogiri&#039;s Isekai Munchkin manga announced an additional pair of cast on Thursday. The anime will premiere on January 8, 2027 on Tokyo MX. Voice actors Makoto Furukawa (Tefuda ga Oome no Victoria) and Ruriko Aoki (Reiwa no Dara-san)...',
      '2026-12-24'
    )
    expect(facts.cast).toEqual(['Makoto Furukawa', 'Ruriko Aoki'])
    expect(facts.about).toEqual(
      expect.arrayContaining(['author|Yuu Shimizu', 'author|Makoto Aogiri'])
    )
  })

  test('reads channels and the number of episodes', () => {
    const facts = read(
      "Additional Cast for 'Spirit Circle' Announced",
      'The official website for the television anime adaptation of Satoshi Mizukami&#039;s Spirit Circle manga announced additional cast on Sunday. The anime premiered with its first seven episodes airing consecutively as a three-hour special on Tokyo MX on Sunday at 6 p.m., followed by broadcasts on BS12, Sun TV, and other stations. The 18-episode series will continue airing weekly from episode 8 onward. Cast Azuma-sensei: Susumu Chiba (Chiyu Mahou) Rei: Fuuka Izumi (Foo)'
    )
    expect(facts.about.toSorted()).toEqual([
      'author|Satoshi Mizukami',
      'channel|BS12',
      'channel|Sun TV',
      'channel|Tokyo MX',
      'episodes|18',
    ])
    expect(facts.cast).toHaveLength(2)
  })
})

test('reads the age and the works of a person who died', () => {
  const facts = read(
    'Horror Manga Creator Hideshi Hino Dies at 80',
    'Hideshi Hino, the manga creator known for Zouroku no Kibyou and Jigokuhen, died on December 21. He was 80.',
    '2026-12-26'
  )
  expect(facts.about.toSorted()).toEqual([
    'age|80',
    'died|2026-12-21',
    'knownFor|Jigokuhen',
    'knownFor|Zouroku no Kibyou',
  ])
})

describe('a date without a year', () => {
  const dated = (day: string, published: string) =>
    read(
      "Manga 'Foo Bar' Concludes with 3rd Volume",
      `The Foo Bar manga will end with its third volume, scheduled to be released on ${day}.`,
      published
    ).dated

  test('is the next one when it is near', () => {
    expect(dated('January 7', '2026-12-27')[0]).toContain('|2027-01-07|')
    expect(dated('December 30', '2026-12-27')[0]).toContain('|2026-12-30|')
  })
  test('is left out when it could be of either year', () => {
    expect(dated('August 20', '2026-12-27')).toBeUndefined()
  })
})

test('no sentence of the source is kept', () => {
  const html =
    'Mayo Momoyo&#039;s Foo Bar light novel will end with its eighth volume because the author wants to rest after a long and happy journey.'
  const facts = read("Light Novel 'Foo Bar' Concludes with 8th Volume", html)
  for (const value of Object.values(facts).flat())
    expect(String(value).split(' ').length).toBeLessThan(8)
})
