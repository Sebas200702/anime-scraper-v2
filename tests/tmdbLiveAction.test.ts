import { describe, expect, test } from 'bun:test'
import {
  classifyTmdbGenres,
  resolveTmdbId,
} from '../src/libs/images/tmdb/liveAction.js'

describe('classifyTmdbGenres', () => {
  test('genero sin Animation es accion real', () => {
    expect(
      classifyTmdbGenres([
        { id: 18, name: 'Drama' },
        { id: 9648, name: 'Mystery' },
      ])
    ).toBe('live-action')
  })

  test('genero 16 es animado aunque haya otros', () => {
    expect(
      classifyTmdbGenres([
        { id: 18, name: 'Drama' },
        { id: 16, name: 'Animation' },
      ])
    ).toBe('animated')
  })

  test('sin generos es desconocido (no se borra)', () => {
    expect(classifyTmdbGenres([])).toBe('unknown')
    expect(classifyTmdbGenres(undefined)).toBe('unknown')
  })
})

describe('resolveTmdbId', () => {
  test('el id externo gana sobre el de la tarea', () => {
    expect(resolveTmdbId(10, 20)).toBe(10)
  })

  test('usa el payload cuando el externo es null', () => {
    expect(resolveTmdbId(null, 20)).toBe(20)
  })

  test('sin ninguno devuelve null', () => {
    expect(resolveTmdbId(null, null)).toBeNull()
    expect(resolveTmdbId(undefined, undefined)).toBeNull()
  })
})
