import { MiruroParseError } from './miruro-error.js'

/**
 * Conversor estricto del literal JS que SvelteKit/devalue embebe en cada
 * chunk del SSR (`__sveltekit_jjd15k.resolve(N, () => <literal>)`).
 *
 * Límite de confianza: nunca se evalúa código de la página (ni `eval` ni
 * `new Function`, ni sobre el HTML completo ni sobre el chunk). Se eligió la
 * conversión del literal a valores con un escáner propio en vez de evaluar
 * el chunk en un contexto aislado porque el payload es data de terceros: un
 * literal inesperado debe fallar en voz alta (MiruroParseError) y no
 * ejecutarse dentro del proceso del scraper (un `while (true)` en un
 * synopsis hostil colgaría el proceso con `new Function`). El tradeoff es
 * que si Miruro cambia la serialización a algo que no sea literal puro
 * (`new Date(...)`, `Map([...])`, template literals, funciones), el parser
 * falla con error tipado y se extiende caso por caso — nunca con ejecución.
 *
 * Gramática aceptada (validada contra fixtures SSR de Miruro): objetos con
 * claves bare o entre comillas, arrays, strings con comillas dobles o
 * simples y escapes JS (`\' \" \\ \/ \` \xHH \uHHHH \n \t \r \b \f \v \0` y
 * continuación de línea), números JS (incluye `.5` sin cero inicial) y
 * `true`/`false`/`null`. No hay comas finales ni claves numéricas bare: si
 * aparecen, es un cambio de formato y falla en voz alta.
 */
export const parseMiruroLiteral = (payload: string): unknown => {
  let i = 0
  const n = payload.length

  // Anotación en la variable (no en la flecha): es lo que TypeScript exige
  // para que la llamada a `fail` sea un "never-returning call" y estreche el
  // flujo posterior.
  const fail: (reason: string) => never = (reason) => {
    const context = JSON.stringify(payload.slice(i, i + 24))
    throw new MiruroParseError(
      `literal devalue inválido: ${reason} (offset ${i}: ${context})`,
    )
  }

  const requireChar = (): string => {
    const c = payload.charAt(i)
    if (c === '') fail('fin inesperado del payload')
    return c
  }

  const skipWhitespace = (): void => {
    for (;;) {
      const c = payload.charAt(i)
      if (c !== ' ' && c !== '\t' && c !== '\r' && c !== '\n') return
      i += 1
    }
  }

  const parseString = (): string => {
    const quote = requireChar()
    if (quote !== '"' && quote !== "'") fail('comilla esperada')
    i += 1
    let out = ''
    while (i < n) {
      const c = payload.charAt(i)
      if (c === quote) {
        i += 1
        return out
      }
      if (c === '\\') {
        const escape = payload.charAt(i + 1)
        if (escape === '') fail('escape truncado al final del payload')
        i += 2
        if (escape === 'x') {
          const hex = payload.slice(i, i + 2)
          if (!/^[0-9a-fA-F]{2}$/.test(hex)) fail('escape \\x inválido')
          out += String.fromCharCode(Number.parseInt(hex, 16))
          i += 2
          continue
        }
        if (escape === 'u') {
          const hex = payload.slice(i, i + 4)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('escape \\u inválido')
          out += String.fromCharCode(Number.parseInt(hex, 16))
          i += 4
          continue
        }
        if (escape === '\n') continue
        if (escape === 'n') out += '\n'
        else if (escape === 't') out += '\t'
        else if (escape === 'r') out += '\r'
        else if (escape === 'b') out += '\b'
        else if (escape === 'f') out += '\f'
        else if (escape === 'v') out += '\v'
        else if (escape === '0') out += '\0'
        else if (
          escape === quote ||
          escape === '\\' ||
          escape === '/' ||
          escape === '`' ||
          escape === "'" ||
          escape === '"'
        ) {
          out += escape
        } else {
          fail(`escape \\${escape} no soportado`)
        }
        continue
      }
      out += c
      i += 1
    }
    return fail('string sin cerrar')
  }

  const parseObject = (): Record<string, unknown> => {
    i += 1
    const obj: Record<string, unknown> = {}
    skipWhitespace()
    if (requireChar() === '}') {
      i += 1
      return obj
    }
    for (;;) {
      skipWhitespace()
      const c = requireChar()
      let key: string
      if (c === '"' || c === "'") {
        key = parseString()
      } else {
        const bare = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(payload.slice(i))
        if (bare === null) fail(`clave inválida ${payload.slice(i, i + 12)}`)
        key = bare[0] as string
        i += key.length
      }
      skipWhitespace()
      if (requireChar() !== ':') fail("':' esperado tras la clave")
      i += 1
      obj[key] = parseValue()
      skipWhitespace()
      const next = requireChar()
      if (next === ',') {
        i += 1
        continue
      }
      if (next === '}') {
        i += 1
        return obj
      }
      fail("',' o '}' esperado en el objeto")
    }
  }

  const parseArray = (): unknown[] => {
    i += 1
    const arr: unknown[] = []
    skipWhitespace()
    if (requireChar() === ']') {
      i += 1
      return arr
    }
    for (;;) {
      arr.push(parseValue())
      skipWhitespace()
      const next = requireChar()
      if (next === ',') {
        i += 1
        continue
      }
      if (next === ']') {
        i += 1
        return arr
      }
      fail("',' o ']' esperado en el array")
    }
  }

  function parseValue(): unknown {
    skipWhitespace()
    const c = requireChar()
    if (c === '"' || c === "'") return parseString()
    if (c === '{') return parseObject()
    if (c === '[') return parseArray()
    const number = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(
      payload.slice(i),
    )
    if (number !== null) {
      const text = number[0] as string
      i += text.length
      return Number(text)
    }
    if (payload.startsWith('null', i)) {
      i += 4
      return null
    }
    if (payload.startsWith('true', i)) {
      i += 4
      return true
    }
    if (payload.startsWith('false', i)) {
      i += 5
      return false
    }
    return fail(`token inesperado ${payload.slice(i, i + 20)}`)
  }

  const value = parseValue()
  skipWhitespace()
  if (i !== n) fail('contenido sobrante tras el valor')
  return value
}
