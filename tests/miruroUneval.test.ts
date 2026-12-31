import { describe, expect, test } from 'bun:test'
import { MiruroParseError } from '../src/libs/miruro/miruro-error.js'
import {
  parseMiruroHydration,
  parseMiruroLiteral,
} from '../src/libs/miruro/miruro-literal.js'

/**
 * Gramática de hydratación de SvelteKit/devalue (v4.3.x): los payloads del
 * SSR pueden llegar como literal puro (modo estricto, `parseMiruroLiteral`)
 * o en forma "uneval" (`(function(params){...;return expr}(args))`) cuando
 * la carga tiene valores no-JSON (refs repetidas, arrays con holes, Map/Set,
 * undefined). El modo hydratación interpreta esa forma SIN eval: un
 * intérprete estricto que falla en voz alta ante cualquier token fuera de
 * la gramática (límite de confianza del proyecto).
 */

describe('parseMiruroHydration: forma uneval (IIFE de devalue@4.3.x)', () => {
  test('sample del oráculo devalue: objeto con refs repetidas y void 0', () => {
    // Generado con devalue@4.3.2 uneval() sobre una card con format undefined.
    const payload = String.raw`(function(a){a.external_ids={mal:["38656"],animeschedule:["darwins-game"]};a.title={romaji:"Darwin's Game"};a.episode_counts={raw:11,sub:11,dub:11};a.genres=["Action","Mystery"];a.format=void 0;return {type:"data",data:{items:[a,a],holes:[1,void 0,void 0,void 0,"desc"]},uses:{}}}({}))`
    const value = parseMiruroHydration(payload) as {
      type: string
      data: { items: Array<Record<string, unknown>>; holes: unknown[] }
      uses: Record<string, unknown>
    }
    expect(value.type).toBe('data')
    // [a, a]: la MISMA referencia dos veces (semántica de refs de devalue).
    expect(value.data.items[0]).toBe(value.data.items[1])
    const card = value.data.items[0] as Record<string, unknown>
    expect(card.episode_counts).toEqual({ raw: 11, sub: 11, dub: 11 })
    expect(card.format).toBeUndefined()
    expect(value.data.holes).toEqual([
      1,
      undefined,
      undefined,
      undefined,
      'desc',
    ])
  })

  test('statements llenan los args: params llegan por posición y se mutan', () => {
    // Forma observada en /discover: cards de spotlights con params por grupo.
    const payload = String.raw`(function(a,b,c,d){a.mal=["38656"];a.animeschedule=["darwins-game"];b.romaji="Darwin's Game";c.raw=11;c.sub=11;c.dub=11;d[0]="Action";d[3]="Thriller";return {id:"tok-x",externalIds:a,title:b,episodeCounts:c,genres:d}}({},{},{},Array(4)))`
    const value = parseMiruroHydration(payload) as Record<string, unknown>
    expect(value.id).toBe('tok-x')
    expect(value.externalIds).toEqual({
      mal: ['38656'],
      animeschedule: ['darwins-game'],
    })
    expect(value.title).toEqual({ romaji: "Darwin's Game" })
    expect(value.episodeCounts).toEqual({ raw: 11, sub: 11, dub: 11 })
    // Array(4) con índices llenados por statements: [0] y [3] definidos, [1]/[2] holes.
    const genres = value.genres as unknown[]
    expect(genres).toHaveLength(4)
    expect(genres[0]).toBe('Action')
    expect(genres[3]).toBe('Thriller')
    expect(genres[1]).toBeUndefined()
  })

  test('refs vivas entre params: un statement referencia a otro param', () => {
    const payload = String.raw`(function(a,b){b.parent=a;a.x=1;return {child:b}}({},{gradiente:2}))`
    const value = parseMiruroHydration(payload) as {
      child: { parent: { x: number } }
    }
    expect(value.child.parent.x).toBe(1)
  })

  test('arg primitivo repetido (string largo de synopsis hoisteado, forma tanuki)', () => {
    // Forma real del chunk uneval de tanuki-to-kitsune-tv: el description se
    // repite y sale como parámetro con string por argumento.
    const payload = String.raw`(function(a){return [{cluster_id:null,data:[{id:"tok-show",description:a},{id:"tok-card",synopsis:a}]}]}("texto largo repetido"))`
    const value = parseMiruroHydration(payload) as Array<{
      cluster_id: string | null
      data: Array<{ id: string; description?: string; synopsis?: string }>
    }>
    expect(value[0]?.data[0]?.description).toBe('texto largo repetido')
    expect(value[0]?.data[1]?.synopsis).toBe('texto largo repetido')
  })

  test('arrays con holes dentro de la expresión return', () => {
    const payload = String.raw`(function(a){return [a,,,"fin"]}("x"))`
    const value = parseMiruroHydration(payload) as unknown[]
    expect(value[0]).toBe('x')
    expect(value[1]).toBeUndefined()
    expect(value[3]).toBe('fin')
  })

  test('marcador defer de SvelteKit: __sveltekit_jjd15k.defer(N) → sentinel', () => {
    const payload = String.raw`{detail:{id:"tok-d",name:"x"},characters:__sveltekit_jjd15k.defer(1),episodes:__sveltekit_jjd15k.defer(6)}`
    const value = parseMiruroHydration(payload) as {
      detail: { id: string }
      characters: { defer: number }
      episodes: { defer: number }
    }
    expect(value.detail.id).toBe('tok-d')
    expect(value.characters).toEqual({ defer: 1 })
    expect(value.episodes).toEqual({ defer: 6 })
  })

  test('otras formas IIFE no observadas en el SSR → MiruroParseError (extensión caso por caso)', () => {
    // La familia observada es devalue@4.3.x (params + statements + return).
    // La forma con `let` internos es de devalue moderno y NO aparece en el
    // SSR de Miruro: si aparece, es un cambio de formato y falla en voz alta.
    expect(() =>
      parseMiruroHydration(
        String.raw`(function(){let a={};a.message="hola";a.self=a;return a}())`
      )
    ).toThrow(MiruroParseError)
  })
})

describe('parseMiruroHydration: límites de confianza (nunca eval, nunca silencio)', () => {
  test('identificador fuera de la lista de params → MiruroParseError (anti-eval)', () => {
    // Si el intérprete evaluara el código, `globalThis` resolvería a objeto real.
    expect(() =>
      parseMiruroHydration(
        String.raw`(function(a){return [a, globalThis]}("x"))`
      )
    ).toThrow(MiruroParseError)
  })

  test('código hostil en el cuerpo se rechaza sin ejecutarse (sonda anti-eval)', () => {
    const payload = String.raw`(function(a){a.x=(globalThis.__miruroPoisonUneval = 1, 2);return a}({}))`
    expect(() => parseMiruroHydration(payload)).toThrow(MiruroParseError)
    expect(
      (globalThis as Record<string, unknown>).__miruroPoisonUneval
    ).toBeUndefined()
  })

  test('sentencia sobre un param desconocido → MiruroParseError', () => {
    expect(() =>
      parseMiruroHydration(
        String.raw`(function(a){zz.mal=[1];return {x:a}}({}))`
      )
    ).toThrow(MiruroParseError)
  })

  test('uneval anidado dentro del cuerpo → MiruroParseError (no observado en el SSR)', () => {
    expect(() =>
      parseMiruroHydration(
        String.raw`(function(a){return [ (function(b){return b}({})) ]}({}))`
      )
    ).toThrow(MiruroParseError)
  })

  test('payload truncado → MiruroParseError', () => {
    expect(() =>
      parseMiruroHydration(String.raw`(function(a){a.x=1;return {v:a}}`)
    ).toThrow(MiruroParseError)
  })
})

describe('parseMiruroLiteral (modo estricto, contrato vigente)', () => {
  test('sigue rechazando la forma uneval, Array(n), void 0 y marcadores defer', () => {
    expect(() =>
      parseMiruroLiteral(String.raw`(function(a){return [a]}("x"))`)
    ).toThrow(MiruroParseError)
    expect(() => parseMiruroLiteral('Array(3)')).toThrow(MiruroParseError)
    expect(() => parseMiruroLiteral('[void 0]')).toThrow(MiruroParseError)
    expect(() => parseMiruroLiteral('{a:__sveltekit_jjd15k.defer(1)}')).toThrow(
      MiruroParseError
    )
  })

  test('literal puro sigue parseando igual (differential del comportamiento previo)', () => {
    const value = parseMiruroLiteral(String.raw`{a:1,b:'x',c:[true,null]}`)
    expect(value).toEqual({ a: 1, b: 'x', c: [true, null] })
  })
})

describe('clave __proto__ en datos de terceros', () => {
  test.each([
    '{__proto__:{polluted:1}}',
    '{"__proto__":{polluted:1}}',
    String.raw`{"\x5f_proto__":1}`,
    '[{a:{__proto__:null}}]',
  ])('literal %s falla en voz alta', (payload) => {
    expect(() => parseMiruroLiteral(payload)).toThrow(MiruroParseError)
    expect(() => parseMiruroHydration(payload)).toThrow(MiruroParseError)
  })

  test('asignación uneval a.__proto__=… falla en voz alta', () => {
    const payload =
      '(function(a,b){a.__proto__=b;return a}({},{polluted:1}))'
    expect(() => parseMiruroHydration(payload)).toThrow(MiruroParseError)
  })

  test('constructor y prototype siguen siendo datos normales', () => {
    const value = parseMiruroLiteral('{constructor:"a",prototype:"b"}')
    expect(value).toEqual({ constructor: 'a', prototype: 'b' })
  })
})
