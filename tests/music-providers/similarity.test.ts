import { describe, expect, test } from 'bun:test'
import {
  MIN_TITLE_SIMILARITY,
  titleSimilarity,
} from '../../src/libs/music-providers/similarity.js'

describe('titleSimilarity', () => {
  test('threshold is 0.6', () => expect(MIN_TITLE_SIMILARITY).toBe(0.6))

  test('ignores case, punctuation and bracketed suffixes', () => {
    expect(titleSimilarity('Tank!', 'tank')).toBe(1)
    expect(titleSimilarity('Tank! (TV stretch)', 'Tank!')).toBe(1)
    expect(titleSimilarity('Tank! [Remastered]', 'TANK')).toBe(1)
  })

  test('unrelated titles fall under the threshold', () => {
    expect(titleSimilarity('Tank!', 'Gurenge')).toBeLessThan(0.6)
    expect(titleSimilarity('', 'Tank!')).toBe(0)
  })

  test('near-identical titles pass the threshold', () => {
    expect(titleSimilarity('Unravel', 'Unraveled')).toBeGreaterThanOrEqual(0.6)
  })

  test('works on Japanese titles', () => {
    expect(titleSimilarity('紅蓮華', '紅蓮華')).toBe(1)
    expect(titleSimilarity('紅蓮華', '残酷な天使のテーゼ')).toBeLessThan(0.6)
  })
})
