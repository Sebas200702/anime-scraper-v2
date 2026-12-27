import { describe, expect, test } from 'bun:test'
import { toLogo } from '../../src/libs/images/magazines/commons.js'

const info = (extra: Record<string, unknown> = {}) => ({
  thumburl:
    'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a.svg/500px-a.svg.png?utm_source=x',
  url: 'https://upload.wikimedia.org/wikipedia/commons/a/a.svg',
  descriptionurl: 'https://commons.wikimedia.org/wiki/File:a.svg',
  extmetadata: {
    LicenseShortName: { value: 'CC BY-SA 3.0' },
    LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/3.0' },
    Artist: { value: '<a href="//x">Ben &amp; Kat</a>\n' },
  },
  ...extra,
})

describe('toLogo', () => {
  test('PNG thumbnail without tracking, licence and plain author', () => {
    expect(toLogo(info())).toEqual({
      src: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a.svg/500px-a.svg.png',
      license: 'CC BY-SA 3.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0',
      author: 'Ben & Kat',
      filePageUrl: 'https://commons.wikimedia.org/wiki/File:a.svg',
    })
  })
  test('missing fields are null; an SVG url is never stored', () => {
    expect(toLogo(info({ extmetadata: {} }))).toMatchObject({
      license: null,
      licenseUrl: null,
      author: null,
    })
    expect(toLogo(info({ thumburl: info().url }))).toBeNull()
  })
})
