/** Is a sentence news, a reminder, or neither? Every one is invented. */
import { describe, expect, test } from 'bun:test'
import { noveltyOf } from '../src/libs/news/novelty.js'
import type { NewsNovelty } from '../src/types/news.js'

const publishedAt = new Date('2026-12-27T10:00:00Z')

describe('news: novelty of a sentence', () => {
  test.each<[string, NewsNovelty]>([
    ['The staff announced that NAME will voice Vera.', 'new'],
    ['NAME joins the cast as Vera.', 'new'],
    ['The new cast members are NAME and two others.', 'new'],
    ['NAME was previously announced as Vera.', 'background'],
    ['Previously announced cast members include NAME.', 'background'],
    ['NAME returns as Vera.', 'background'],
    ['NAME sang the theme of the first season.', 'background'],
    ['It was announced on March 3 that NAME will voice Vera.', 'background'],
    ['The cast includes NAME as Vera.', 'unknown'],
    ['The staff revealed a visual for the anime, which stars NAME.', 'unknown'],
    ['The staff announced a sequel, and NAME returns as Vera.', 'unknown'],
  ])('%s → %s', (from, label) => {
    const at = from.indexOf('NAME')
    expect(noveltyOf({ from, at }, undefined, publishedAt)).toBe(label)
  })

  test('another season than that of the news is background', () => {
    const from = 'The second season stars NAME.'
    const at = from.indexOf('NAME')
    expect(noveltyOf({ from, at }, 'final', publishedAt)).toBe('background')
  })
})
