import { describe, expect, test } from 'bun:test'
import { MusicPreviewResolver } from '../../src/libs/music-providers/preview-resolver.js'
import type {
  MusicPreview,
  MusicPreviewProvider,
} from '../../src/libs/music-providers/preview-types.js'
import type { MusicLookupResult } from '../../src/libs/music-providers/registry.js'
import { lookup } from './fixtures.js'

const preview = (provider: string, matchScore: number): MusicPreview => ({
  provider,
  previewUrl: `https://${provider}/p.mp3`,
  trackName: 'Tank!',
  artistName: 'S',
  matchScore,
})
const provider = (
  id: string,
  run: () => Promise<MusicPreview[]>
): MusicPreviewProvider => ({ id, resolvePreview: run })
const store = (result: MusicLookupResult) => ({
  loadLookup: async () => result,
})
const found = store({ status: 'found', lookup: lookup() })

describe('MusicPreviewResolver', () => {
  test('null when the music row is missing', async () => {
    const r = new MusicPreviewResolver([], store({ status: 'missing' }))
    expect(await r.resolve(1)).toBeNull()
  })

  test('empty when the row is unresolvable', async () => {
    const r = new MusicPreviewResolver([], store({ status: 'unresolvable' }))
    expect(await r.resolve(1)).toEqual({ previews: [] })
  })

  test('a failing or hanging provider does not drop the others; best score first', async () => {
    const r = new MusicPreviewResolver(
      [
        provider('boom', async () => {
          throw new Error('503')
        }),
        provider('slow', () => new Promise(() => {})),
        provider('a', async () => [preview('a', 0.7)]),
        provider('b', async () => [preview('b', 0.9)]),
      ],
      found,
      { providerDeadlineMs: 20 }
    )
    const out = await r.resolve(7)
    expect(out?.previews.map((p) => p.provider)).toEqual(['b', 'a'])
  })
})
