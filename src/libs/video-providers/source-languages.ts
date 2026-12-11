/**
 * Language metadata shared by the Spanish providers.
 *
 * Subtitled releases carry Japanese audio with burned-in Spanish subs; a dub
 * is Latin American (`es-419`) or Castilian (`es`).
 */
import type { VideoAudioTrack } from './types.js'

export type SpanishDubLanguage = 'es-419' | 'es'

export interface SourceLanguages {
  readonly audioLanguage: string
  readonly hardsubLanguage: string | null
}

export const spanishSourceLanguages = (
  audio: VideoAudioTrack,
  dubLanguage: SpanishDubLanguage
): SourceLanguages =>
  audio === 'sub'
    ? { audioLanguage: 'ja', hardsubLanguage: 'es' }
    : { audioLanguage: dubLanguage, hardsubLanguage: null }
