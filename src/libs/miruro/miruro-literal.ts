import { MiruroParseError } from './miruro-error.js'

/**
 * Conversor estricto del literal JS que SvelteKit/devalue embebe en cada
 * chunk del SSR (`__sveltekit_jjd15k.resolve(N, () => <literal>)`) y en las
 * entradas inline de hydratación (`kit.start(app, element, { data: [...] })`).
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
 *
 * Modo hydratación (`hydration: true`): además acepta la serialización
 * "uneval" de devalue@4.3.x — la forma que SvelteKit emite cuando el payload
 * trae valores no-JSON (refs repetidas, arrays con huecos, `undefined`). Su
 * forma es `(function(params){statements; return expr}(args))`: los params
 * reciben los args por posición (`{}` para objetos, `Array(n)` para arrays
 * con huecos, literales para primitivos repetidos), los statements los
 * llenan (`a.clave=v`, `a[i]=v`, con referencias vivas entre params) y el
 * `return` produce el valor. También acepta `void 0`, `Infinity`/`NaN` y el
 * marcador de streaming `__sveltekit_jjd15k.defer(N)` (los chunks
 * `.resolve` traen el valor real; el marcador queda como sentinel
 * `{defer:N}`). Todo lo demás (uneval anidado, `new Date(...)`, llamadas,
 * operadores) falla en voz alta: si la forma aparece, es un cambio de
 * serialización y se extiende caso por caso — nunca con ejecución.
 */

export interface MiruroHydrationOptions {
  /**
   * Acepta la forma uneval de devalue@4.3.x, `Array(n)`, `void 0`,
   * `Infinity`/`NaN` y los marcadores `__sveltekit_jjd15k.defer(N)`.
   * Sin esta opción el contrato es el literal puro histórico.
   */
  readonly hydration?: boolean
}

export const parseMiruroLiteral = (
  payload: string,
  options: MiruroHydrationOptions = {}
): unknown => {
  const hydration = options.hydration === true
  let i = 0
  const n = payload.length

  // Anotación en la variable (no en la flecha): es lo que TypeScript exige
  // para que la llamada a `fail` sea un "never-returning call" y estreche el
  // flujo posterior.
  const fail: (reason: string) => never = (reason) => {
    const context = JSON.stringify(payload.slice(i, i + 24))
    throw new MiruroParseError(
      `literal devalue inválido: ${reason} (offset ${i}: ${context})`
    )
  }

  // Datos de terceros: asignar `__proto__` cambiaría el prototipo del objeto
  // en vez de crear una clave, así que se rechaza.
  const assertSafeKey = (key: string): void => {
    if (key === '__proto__') fail('clave __proto__ no permitida')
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
      assertSafeKey(key)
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
      skipWhitespace()
      // Hueco de array (`,,` o al inicio): solo en modo hydratación — devalue
      // serializa arrays con huecos como `[a,,b]`; en modo estricto siguen
      // siendo un cambio de formato que falla en voz alta.
      if (hydration && payload.charAt(i) === ',') {
        arr.push(undefined)
        i += 1
        continue
      }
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
    if (hydration) {
      if (c === '(') {
        if (unevalDepth > 0) fail('uneval anidado dentro de una forma uneval')
        return parseUnevalIife()
      }
      if (payload.startsWith('Array(', i)) {
        const m = /^Array\((\d+)\)/.exec(payload.slice(i))
        if (m === null) fail('Array(n) inválido')
        i += (m[0] as string).length
        return new Array(Number(m[1]))
      }
      if (payload.startsWith('void 0', i)) {
        i += 6
        return undefined
      }
      for (const special of ['Infinity', 'NaN'] as const) {
        if (payload.startsWith(special, i)) {
          i += special.length
          return special === 'Infinity' ? Number.POSITIVE_INFINITY : Number.NaN
        }
      }
      if (payload.startsWith('-Infinity', i)) {
        i += 9
        return Number.NEGATIVE_INFINITY
      }
      const defer = /^__sveltekit_[a-z0-9]+\.defer\((\d+)\)/.exec(
        payload.slice(i)
      )
      if (defer !== null) {
        i += defer[0].length
        return { defer: Number(defer[1]) }
      }
      // Los keywords van antes del branch de refs: `null`/`true`/`false`
      // también matchean el patrón de identificador.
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
      const ref = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(payload.slice(i))
      if (ref !== null) {
        const name = ref[0] as string
        if (refs !== null && refs.has(name)) {
          i += name.length
          return refs.get(name)
        }
        fail(`referencia a '${name}' fuera de la lista de params uneval`)
      }
    }
    const number = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(
      payload.slice(i)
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

  // --- Forma uneval de devalue@4.3.x (solo modo hydratación) ---

  /** Profundidad de formas uneval activas: dentro de una no se admiten otras. */
  let unevalDepth = 0
  /** Params del uneval activo → valores (con referencias vivas). */
  let refs: Map<string, unknown> | null = null

  type UnevalTarget =
    | { kind: 'prop'; key: string }
    | { kind: 'index'; key: number }

  interface UnevalStatement {
    readonly name: string
    readonly target: UnevalTarget
    /** Offset del RHS en el payload: se re-lee con el scope ya bindeado. */
    readonly rhs: number
  }

  /**
   * Escaneo estructural de un valor (sin producir valor ni resolver refs):
   * avanza `i` hasta el fin del valor. Solo sirve para delimitar el texto de
   * los RHS/`return` de un uneval; el valor real se re-lee con `parseValue`
   * cuando el scope está bindeado (semántica de referencias vivas).
   */
  const skipLenientValue = (): void => {
    skipWhitespace()
    const c = requireChar()
    if (c === '"' || c === "'") {
      parseString()
      return
    }
    if (c === '{' || c === '[') {
      // Cuerpos balanceados respetando strings: los pares () {} [] se cuentan
      // juntos porque los RHS legítimos no abren paréntesis (nested uneval o
      // llamadas fallan al re-leer con parseValue).
      const open = c
      const close = c === '{' ? '}' : ']'
      let depth = 0
      for (;;) {
        const ch = payload.charAt(i)
        if (ch === '') fail('fin inesperado del payload')
        if (ch === '"' || ch === "'") {
          parseString()
          continue
        }
        if (ch === open) depth += 1
        else if (ch === close) {
          depth -= 1
          if (depth === 0) {
            i += 1
            return
          }
        }
        i += 1
      }
    }
    if (payload.startsWith('Array(', i)) {
      const m = /^Array\((\d+)\)/.exec(payload.slice(i))
      if (m === null) fail('Array(n) inválido')
      i += (m[0] as string).length
      return
    }
    if (payload.startsWith('void 0', i)) {
      i += 6
      return
    }
    for (const special of ['Infinity', 'NaN', '-Infinity'] as const) {
      if (payload.startsWith(special, i)) {
        i += special.length
        return
      }
    }
    const defer = /^__sveltekit_[a-z0-9]+\.defer\((\d+)\)/.exec(
      payload.slice(i)
    )
    if (defer !== null) {
      i += defer[0].length
      return
    }
    const number = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(
      payload.slice(i)
    )
    if (number !== null) {
      i += (number[0] as string).length
      return
    }
    const ref = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(payload.slice(i))
    if (ref !== null) {
      i += (ref[0] as string).length
      return
    }
    fail(`token inesperado en uneval ${payload.slice(i, i + 20)}`)
  }

  /**
   * Interpreta una forma uneval `(function(params){...; return expr}(args))`
   * con la semántica de devalue@4.3.x: los params se bindean por posición
   * desde los args (autocontenidos, sin refs), los statements mutan esos
   * objetos en orden (referencias vivas entre params) y el `return` produce
   * el valor con los refs ya resueltos.
   */
  const parseUnevalIife = (): unknown => {
    const header = /^\(function\(([^)]*)\)\{/.exec(payload.slice(i))
    if (header === null) {
      fail(`cabecera uneval inválida ${payload.slice(i, i + 40)}`)
    }
    const paramList =
      (header[1] as string).length === 0
        ? []
        : (header[1] as string).split(',').map((p) => p.trim())
    for (const p of paramList) {
      if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(p)) {
        fail(`param uneval inválido '${p}'`)
      }
    }
    i += (header[0] as string).length

    // Paso 1: delimitar statements y la expresión `return` (solo offsets).
    const statements: UnevalStatement[] = []
    let returnOffset = -1
    for (;;) {
      skipWhitespace()
      if (
        payload.startsWith('return', i) &&
        !/[A-Za-z0-9_$]/.test(payload.charAt(i + 6))
      ) {
        i += 6
        returnOffset = i
        break
      }
      const stmt =
        /^([A-Za-z_$][A-Za-z0-9_$]*)(?:\.([A-Za-z_$][A-Za-z0-9_$]*)|\[(\d+)\])=/.exec(
          payload.slice(i)
        )
      if (stmt === null) {
        fail(`sentencia uneval inválida ${payload.slice(i, i + 24)}`)
      }
      const name = stmt[1] as string
      if (stmt[2] !== undefined) assertSafeKey(stmt[2])
      const target: UnevalTarget =
        stmt[2] !== undefined
          ? { kind: 'prop', key: stmt[2] }
          : { kind: 'index', key: Number(stmt[3]) }
      i += (stmt[0] as string).length
      const rhs = i
      skipLenientValue()
      statements.push({ name, target, rhs })
      skipWhitespace()
      if (payload.charAt(i) === ';') i += 1
    }
    if (returnOffset === -1) fail('return uneval ausente')
    skipLenientValue()
    skipWhitespace()
    if (requireChar() !== '}') fail("'}' esperado tras el return uneval")
    i += 1
    skipWhitespace()
    if (requireChar() !== '(') fail("'(' de argumentos uneval esperado")
    i += 1
    // Paso 2: args autocontenidos (sin refs: es el estado del scope vacío).
    const args: unknown[] = []
    for (;;) {
      skipWhitespace()
      if (payload.charAt(i) === ')') {
        i += 1
        break
      }
      args.push(parseValue())
      skipWhitespace()
      const next = requireChar()
      if (next === ',') {
        i += 1
        continue
      }
      if (next === ')') {
        i += 1
        break
      }
      fail("',' o ')' esperado en los args uneval")
    }
    if (args.length !== paramList.length) {
      fail(
        `args uneval ${args.length} ≠ params ${paramList.length} (devalue emite 1:1)`
      )
    }
    // El `)` de cierre del wrapper `(function(...){...}(args))`.
    skipWhitespace()
    if (requireChar() !== ')') fail("')' de cierre del wrapper uneval esperado")
    i += 1
    // El fin del IIFE en el texto: los statements y el `return` se re-leen
    // desde sus offsets (los RHS pueden reordenar `i`), y al terminar la
    // llamada el cursor vuelve acá para que el llamador siga en el payload.
    const iifeEnd = i

    // Paso 3: bindear y ejecutar statements en orden (refs vivas).
    const scope = new Map<string, unknown>()
    paramList.forEach((name, index) => {
      scope.set(name, args[index])
    })
    const outerRefs = refs
    refs = scope
    unevalDepth += 1
    try {
      for (const { name, target, rhs } of statements) {
        if (!scope.has(name)) {
          fail(`sentencia sobre param desconocido '${name}'`)
        }
        const holder = scope.get(name)
        if (holder === null || typeof holder !== 'object') {
          fail(`param uneval '${name}' no es contenedor (objeto o array)`)
        }
        i = rhs
        const value = parseValue()
        // `i` quedó al fin del RHS: el ';' separador se consume acá para que
        // la siguiente sentencia arranque en su propio offset.
        skipWhitespace()
        if (payload.charAt(i) === ';') i += 1
        if (target.kind === 'prop') {
          ;(holder as Record<string, unknown>)[target.key] = value
        } else {
          ;(holder as unknown[])[target.key] = value
        }
      }
      // Paso 4: la expresión `return`, con el scope completo. El `}`, los
      // args y el cierre del wrapper ya se consumieron: `i` vuelve al fin
      // del IIFE.
      i = returnOffset
      const result = parseValue()
      i = iifeEnd
      return result
    } finally {
      unevalDepth -= 1
      refs = outerRefs
    }
  }

  const value = parseValue()
  skipWhitespace()
  if (i !== n) fail('contenido sobrante tras el valor')
  return value
}

/**
 * Modo hydratación: literal puro + forma uneval de devalue@4.3.x +
 * marcadores `__sveltekit_jjd15k.defer(N)`. Ver el doc de
 * `parseMiruroLiteral` para el límite de confianza de cada forma.
 */
export const parseMiruroHydration = (payload: string): unknown =>
  parseMiruroLiteral(payload, { hydration: true })
