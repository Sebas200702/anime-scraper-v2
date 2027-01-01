import { describe, expect, test } from 'bun:test'
import { mergeChapterFacts } from '../src/libs/manga-metadata/merge.js'
import {
  INFERRED_VOLUME,
  keepVolumeOrder,
  placeVolumes,
} from '../src/libs/manga-metadata/volumes/index.js'

type Row = { number: string; volume: string | null }

/** Stored rows `from..to` of one volume, as Postgres returns numerics. */
const span = (from: number, to: number, volume: number | null): Row[] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    number: `${from + i}.00`,
    volume: volume === null ? null : `${volume}.00`,
  }))

/** Volume of each chapter after the placement; adds the ones not stored. */
const resolveAll = (stored: Row[], numbers: number[]) => {
  const missing = numbers.filter(
    (n) => !stored.some(({ number }) => Number(number) === n)
  )
  const rows = [
    ...stored,
    ...missing.map((n) => ({ number: String(n), volume: null })),
  ].map((row) => ({ ...row, sources: ['mangadex'] }))
  const volumes = new Map(rows.map((r) => [Number(r.number), r.volume]))
  for (const { number, volume } of placeVolumes(rows))
    volumes.set(Number(number), volume)
  return numbers.map((n) => {
    const volume = volumes.get(n) ?? null
    return volume === null ? null : Number(volume)
  })
}

describe('keepVolumeOrder', () => {
  const place = (pairs: [number, number][]) =>
    keepVolumeOrder(pairs.map(([number, volume]) => ({ number, volume }))).map(
      ({ number }) => number
    )

  test('one early chapter with a high volume does not discard the rest', () => {
    const pairs: [number, number][] = [
      [1, 70],
      [2, 70],
      [3, 1],
      [12, 2],
      [22, 3],
    ]
    expect(place(pairs)).toEqual([3, 12, 22])
  })

  test('many new chapters tagged 1 do not discard the real volumes', () => {
    const tail = Array.from({ length: 50 }, (_, i): [number, number] => [
      100 + i,
      1,
    ])
    expect(place([[1, 1], [10, 2], [20, 3], ...tail])).toEqual([1, 10, 20])
  })

  test('the merge keeps the volumes after a wrong label', () => {
    const rows = mergeChapterFacts([
      { number: '1', source: 'mangaupdates', volume: '70' },
      { number: '5', source: 'mangaupdates', volume: '1' },
      { number: '12', source: 'mangaupdates', volume: '2' },
    ])
    expect(rows.map(({ volume }) => volume)).toEqual([null, '1', '2'])
  })
})

describe('placeVolumes marks', () => {
  const reported = [...span(1, 9, 1), ...span(10, 18, 2)].map((row) => ({
    ...row,
    sources: ['mangadex'],
  }))
  const mark = ['mangadex', INFERRED_VOLUME]

  test('marks what it fills and settles in one pass', () => {
    const special = { number: '9.50', volume: null, sources: ['mangadex'] }
    expect(placeVolumes([...reported, special])).toEqual([
      { number: '9.50', volume: '1', sources: mark },
    ])
    const settled = { number: '9.50', volume: '1.00', sources: mark }
    expect(placeVolumes([...reported, settled])).toEqual([])
  })

  test('corrects or removes a filled volume the evidence no longer gives', () => {
    const wrong = { number: '9.50', volume: '2.00', sources: mark }
    const tail = { number: '19.00', volume: '2.00', sources: mark }
    expect(placeVolumes([...reported, wrong, tail])).toEqual([
      { number: '9.50', volume: '1', sources: mark },
      { number: '19.00', volume: null, sources: ['mangadex'] },
    ])
  })

  test('replaces a stored mislabel', () => {
    const rows = reported.map((row) =>
      row.number === '3.00' ? { ...row, volume: '70.00' } : row
    )
    expect(placeVolumes(rows)).toEqual([
      { number: '3.00', volume: '1', sources: mark },
    ])
  })
})

describe('placeVolumes with the total of a finished work', () => {
  const placed = (rows: Row[], total: number | null) =>
    placeVolumes(
      rows.map((row) => ({ ...row, sources: ['mangadex'] })),
      total
    ).map(({ number, volume }) => [Number(number), Number(volume)])

  test('a work of one volume has everything in it', () => {
    expect(placed(span(1, 3, null), 1)).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
    ])
    expect(placed(span(1, 3, null), 2)).toEqual([])
    expect(placed([...span(1, 3, 2), ...span(4, 5, null)], 1)).toEqual([])
  })

  test('the tail goes to the last volume once it has begun', () => {
    const rows = [...span(1, 9, 1), ...span(10, 12, 2), ...span(13, 15, null)]
    expect(placed(rows, 2)).toEqual([
      [13, 2],
      [14, 2],
      [15, 2],
    ])
    expect(placed(rows, 3)).toEqual([])
    const long = [...span(1, 9, 1), ...span(10, 12, 2), ...span(13, 90, null)]
    expect(placed(long, 2).at(-1)).toEqual([33, 2])
  })
})

describe('placeVolumes', () => {
  test('keeps the volume the catalog lists', () => {
    expect(resolveAll(span(1, 5, 1), [3])).toEqual([1])
  })

  test('knows nothing of a work without volumes', () => {
    expect(resolveAll(span(1, 60, null), [1, 9.02, 53.6])).toEqual([
      null,
      null,
      null,
    ])
    expect(resolveAll([], [53.6])).toEqual([null])
  })

  describe('special chapters', () => {
    test('puts 9.02 and 53.6 with chapters 9 and 53, listed or not', () => {
      const catalog = [
        ...span(1, 9, 1),
        { number: '9.02', volume: null },
        ...span(10, 18, 2),
        ...span(50, 53, 6),
        ...span(54, 58, 7),
      ]
      expect(resolveAll(catalog, [9.02, 53.6, 55.5])).toEqual([1, 6, 7])
    })

    test('follows the last volume but not the uncollected tail', () => {
      const catalog = [...span(1, 9, 1), ...span(10, 12, null)]
      expect(resolveAll(catalog, [9.5, 10, 10.5])).toEqual([1, null, null])
    })

    test('never goes below an earlier part of the same chapter', () => {
      const catalog = [
        ...span(1, 9, 1),
        { number: '9.50', volume: '2.00' },
        ...span(10, 18, 2),
      ]
      expect(resolveAll(catalog, [9.2, 9.6])).toEqual([1, 2])
    })

    test('puts a prologue before volume 1 in volume 1', () => {
      expect(resolveAll(span(1, 9, 1), [0, 0.5])).toEqual([1, 1])
      expect(resolveAll(span(20, 28, 3), [0.5])).toEqual([null])
    })
  })

  describe('gaps', () => {
    test('fills a hole with the same volume on both sides', () => {
      const catalog = [...span(1, 3, 1), ...span(7, 9, 1)]
      expect(resolveAll(catalog, [4, 5.5, 6])).toEqual([1, 1, 1])
    })

    test('distrusts a volume far longer than any other', () => {
      const catalog = [...span(1, 2, 1), ...span(200, 201, 1)]
      expect(resolveAll(catalog, [3, 100, 199.5])).toEqual([null, null, null])
    })

    test('places missing volumes when the work has a fixed size', () => {
      const catalog = [
        ...span(1, 9, 1),
        ...span(10, 18, 2),
        ...span(19, 27, 3),
        ...span(28, 36, 4),
        ...span(55, 63, 7),
        ...span(64, 72, 8),
      ]
      expect(resolveAll(catalog, [37, 45, 45.5, 46, 54])).toEqual([
        5, 5, 5, 6, 6,
      ])
    })

    test('leaves no loose volumes inside a gap it cannot fill whole', () => {
      const catalog = [
        ...span(1, 8, 1),
        ...span(9, 17, 2),
        ...span(18, 27, 3),
        ...span(28, 36, 4),
        ...span(55, 63, 7),
        ...span(64, 72, 8),
      ]
      const chapters = [37, 38, 43, 44, 47, 48, 53, 54]
      expect(resolveAll(catalog, chapters)).toEqual(chapters.map(() => null))
    })

    test('still extends the volumes next to a gap it cannot fill whole', () => {
      const catalog = [
        ...span(1, 8, 1),
        ...span(9, 17, 2),
        ...span(18, 27, 3),
        ...span(28, 30, 4),
        ...span(55, 63, 7),
        ...span(64, 72, 8),
      ]
      expect(resolveAll(catalog, [31, 35, 40, 45, 54])).toEqual([
        4,
        4,
        null,
        null,
        null,
      ])
    })

    test('fills a gap that touches the newest volume', () => {
      const catalog = [
        ...span(1, 9, 1),
        ...span(10, 18, 2),
        ...span(19, 27, 3),
        ...span(28, 30, 4),
        ...span(37, 40, 5),
      ]
      expect(resolveAll(catalog, [31, 36, 41])).toEqual([4, 4, null])
    })

    test('does not guess from fewer than three complete volumes', () => {
      const catalog = [
        ...span(1, 9, 1),
        ...span(10, 18, 2),
        ...span(28, 36, 4),
        ...span(37, 45, 5),
      ]
      expect(resolveAll(catalog, [20])).toEqual([null])
    })

    test('does not guess when the gap does not fit the sizes seen', () => {
      const catalog = [
        ...span(1, 9, 1),
        ...span(10, 18, 2),
        ...span(19, 27, 3),
        ...span(28, 36, 4),
        ...span(80, 88, 6),
        ...span(89, 97, 7),
      ]
      expect(resolveAll(catalog, [37, 50, 79])).toEqual([null, null, null])
    })
  })
})
