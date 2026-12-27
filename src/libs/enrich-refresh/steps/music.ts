/** `enrich:music-store`: Apple's album, duration and date by song. */
import {
  findAppleTargets,
  musicMetaRepository,
} from '../../../repositories/musicMeta.js'
import type { AppleGet } from '../../music/apple/lookup.js'
import { runApple } from '../../music/apple/run.js'
import type { Step } from '../types.js'
import { memoRows, sumFilled } from './shared.js'

export const musicStep = (get: AppleGet): Step => {
  const targets = memoRows(findAppleTargets, (t) => t.musicId)
  return {
    name: 'music-store',
    intervalDays: 180,
    batch: 200,
    candidates: async () => (await targets.all()).map((t) => t.musicId),
    async run(ids) {
      const { report } = await runApple(
        {
          targets: () => targets.pick(ids),
          save: musicMetaRepository.saveMusicMeta,
          get,
          // A miss is a try like any other: the state holds it.
          marks: { get: async () => ({}), set: async () => {} },
        },
        { dry: false }
      )
      const { album, duration, releaseDate } = report.filled
      return {
        filled: sumFilled({
          album: { filled: album },
          duration: { filled: duration },
          releaseDate: { filled: releaseDate },
        }),
      }
    },
  }
}
