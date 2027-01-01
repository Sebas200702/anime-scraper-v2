import { describe, expect, test } from 'bun:test'
import {
  type KnownWork,
  type ListedVolume,
  acceptList,
  createPages,
  parseVolumes,
  runWikiVolumes,
} from '../src/libs/manga-wiki-volumes/index.js'

const list = (volume: number, chapters: string, parameter = 'ChapterList') =>
  `{{Graphic novel list\n| VolumeNumber = ${volume}\n| ISBN = {{ISBNT|978-4-06}}\n| ${parameter} =\n${chapters}\n| Summary = 99. Not a chapter\n}}`

describe('parseVolumes', () => {
  const read = (chapters: string, parameter?: string) =>
    parseVolumes(list(3, chapters, parameter))[0]?.chapters

  test('reads the ways Wikipedia numbers chapters', () => {
    expect(
      read('{{Numbered list|start=8|{{Nihongo|"A"|あ|A}}|"B [[C|D]]"}}')
    ).toEqual([8, 9])
    expect(
      read('<ol start="8"><li>"A"</li><li value="12">"B"</li></ol>')
    ).toEqual([8, 12])
    expect(
      read('* 008. {{nihongo|"A"|あ}}\n* Chapter 9: "B"\n* Night 10 "C"')
    ).toEqual([8, 9, 10])
    expect(read('*<nowiki>#</nowiki>8 {{Nihongo|"A"|あ}}')).toEqual([8])
    expect(read('{{#invoke:list|ordered|start=8\n|"A"\n|"B"}}')).toEqual([8, 9])
    expect(read('#<li value="8">"A"</li>\n#"B"')).toEqual([8, 9])
    expect(read('Chapters 8–9, 8.5 and a bonus story.')).toEqual([8, 9])
    expect(read('* Chapters 8–11')).toEqual([8, 9, 10, 11])
    expect(read('* Mission: 8–9<ref>12. no</ref>', 'ChapterListCol1')).toEqual([
      8, 9,
    ])
  })

  test('skips the header, and extras without a number', () => {
    expect(
      parseVolumes('{{Graphic novel list/header|Language=Japanese}}')
    ).toEqual([])
    expect(read('* 8. "A"\n* Side story: "B"\n* 8.5. "C"')).toEqual([8])
  })
})

describe('acceptList', () => {
  /** Volumes of nine chapters. */
  const volumes = (count: number): ListedVolume[] =>
    Array.from({ length: count }, (_, v) => ({
      volume: v + 1,
      chapters: Array.from({ length: 9 }, (_, i) => v * 9 + i + 1),
    }))
  const work = (known: Partial<KnownWork> = {}): KnownWork => ({
    reported: new Map(),
    volumes: null,
    chapters: null,
    latest: null,
    isShared: false,
    ...known,
  })
  /** Ten reported chapters, numbered `shift` apart from the list. */
  const reported = (shift: number) =>
    new Map(
      Array.from({ length: 10 }, (_, i) => {
        const chapter = i * 4 + 1
        return [chapter, Math.ceil((chapter + shift) / 9)] as const
      })
    )

  test('needs other sources to agree', () => {
    expect(acceptList(volumes(5), work())).toBeUndefined()
    expect(
      acceptList(volumes(5), work({ reported: reported(0) }))?.get(45)
    ).toBe(5)
    expect(
      acceptList(volumes(5), work({ reported: reported(16) }))
    ).toBeUndefined()
  })

  test('takes the totals of a finished work instead, for its own article', () => {
    expect(acceptList(volumes(5), work({ volumes: 5 }))?.size).toBe(45)
    expect(acceptList(volumes(5), work({ volumes: 6 }))).toBeUndefined()
    expect(
      acceptList(volumes(5), work({ volumes: 5, chapters: 20 }))
    ).toBeUndefined()
    expect(
      acceptList(volumes(5), work({ volumes: 5, isShared: true }))
    ).toBeUndefined()
  })

  test('a running work needs its list to end near the newest chapter', () => {
    expect(acceptList(volumes(5), work({ latest: 52 }))?.size).toBe(45)
    expect(acceptList(volumes(5), work({ latest: 20 }))).toBeUndefined()
    expect(acceptList(volumes(5), work({ latest: 300 }))).toBeUndefined()
  })

  test('a short work does not take the list of the one it comes from', () => {
    const short = new Map(
      Array.from({ length: 8 }, (_, i) => [i + 1, 1] as const)
    )
    expect(
      acceptList(volumes(5), work({ reported: short, isShared: true }))
    ).toBeUndefined()
    expect(
      acceptList(volumes(5), work({ reported: short, volumes: 1 }))
    ).toBeUndefined()
  })

  test('picks the list of the work among its spin-offs', () => {
    const spinOff = [{ volume: 1, chapters: [1, 2, 3] }]
    const found = acceptList(
      [...spinOff, ...volumes(5)],
      work({ reported: reported(0) })
    )
    expect(found?.size).toBe(45)
  })

  test('leaves out extras counted from 1 and numbers of a title', () => {
    const [first, second, ...rest] = volumes(5)
    const found = acceptList(
      [
        { volume: 1, chapters: [...(first?.chapters ?? []), 3000] },
        { volume: 2, chapters: [...(second?.chapters ?? []), 1] },
        ...rest,
      ],
      work({ volumes: 5 })
    )
    expect(found?.get(1)).toBe(1)
    expect(found?.size).toBe(45)
  })

  test('refuses a list with holes between volumes', () => {
    const holed = volumes(5).map(({ volume, chapters }) => ({
      volume,
      chapters: chapters.slice(2),
    }))
    expect(acceptList(holed, work({ volumes: 5 }))).toBeUndefined()
  })
})

describe('runWikiVolumes', () => {
  test('follows the article to its included lists and saves the volumes', async () => {
    const wiki: Record<string, string> = {
      'Work (manga)': 'Intro',
      'List of Work chapters': '* [[List of Work chapters (1–4)|Part 1]]',
      'List of Work chapters (1–4)':
        list(1, '* 1. "A"\n* 2. "B"') + list(2, '* 3. "C"\n* 4. "D"'),
    }
    const pages = createPages({
      wait: async () => {},
      http: async (url) => {
        const titles = new URL(url).searchParams.get('titles')?.split('|') ?? []
        const found = titles.map((title) => ({
          title,
          ...(wiki[title]
            ? { revisions: [{ slots: { main: { content: wiki[title] } } }] }
            : {}),
        }))
        return {
          status: 200,
          text: JSON.stringify({ query: { pages: found } }),
          headers: { get: () => null },
        }
      },
    })
    const saved: [number, [number, number][]][] = []
    const report = await runWikiVolumes([5, 6], {
      pages,
      client: {
        query: async () => ({
          results: {
            bindings: [
              {
                id: { value: '5' },
                title: { value: 'Work (manga)' },
              },
            ],
          },
        }),
      },
      store: {
        load: async () =>
          new Map([
            [5, { reported: new Map(), volumes: 2, chapters: 4, latest: null }],
          ]),
        save: async (id, volumes) => {
          saved.push([id, [...volumes]])
          return volumes.size
        },
      },
    })
    expect(report).toEqual({ works: 1, listed: 1, filled: 4 })
    expect(saved).toEqual([
      [
        5,
        [
          [1, 1],
          [2, 1],
          [3, 2],
          [4, 2],
        ],
      ],
    ])
  })
})
