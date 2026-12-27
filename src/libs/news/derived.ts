/**
 * Titulares sobre una obra derivada (secuela, temporada nueva, película, …) o
 * listas: ahí el título de la original no basta para enlazarla.
 */
const NUMBER =
  '(\\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|quince|veinte)'

const LISTICLES = [
  `^(the )?(top )?${NUMBER} ([\\w-]+ ){0,3}?(anime|manga)( [\\w-]+)? (like|to|that|you|similar)\\b`,
  `^(the )?(top )?${NUMBER} ([\\w-]+ ){0,3}?(shows|movies|films|games|characters|titles|sequels|series)\\b`,
  `\\btop ${NUMBER}\\b`,
  `\\b${NUMBER} (more|other) (\\w+ ){0,3}?(anime|manga|shows|titles|sequels|games)\\b`,
  `\\b(mejores|peores) ${NUMBER}\\b|\\b${NUMBER} (mejores|peores)\\b`,
  `^${NUMBER} (\\w+ )?(clásicos|animes|mangas|juegos|personajes|películas|series)\\b`,
].map((source) => new RegExp(source, 'i'))

export const isListicle = (title: string): boolean =>
  LISTICLES.some((re) => re.test(title.trim()))

const MARKERS =
  /\b(sequels?|spin ?offs?|live action|remakes?|films?|movies?|new season|secuela|precuela|prequel|pel[ií]cula|nueva temporada)\b/

const SEASON = /\b(season|temporada|cour)\b/

const words = (s: string) => s.toLowerCase().replace(/-/g, ' ')

/**
 * ¿El titular habla de algo derivado que el tramo enlazado no nombra? `span` es
 * el texto del título encontrado; `before`, lo que lo precede.
 */
export const isDerived = (
  title: string,
  span: string,
  before: string,
  sameSeason: boolean
): boolean => {
  if (/\b(like|similar to|como|similar a)( the)? $/.test(`${words(before)} `))
    return true
  const headline = words(title)
  const marker = MARKERS.exec(headline)?.[1]
  // "2nd Season … New Season Key Visual": la temporada nombrada es la exacta.
  const named = sameSeason && /season|temporada/.test(marker ?? '')
  if (marker && !named) return !MARKERS.test(words(span))
  // "Gets 2nd Season": solo la entrada de esa temporada es la exacta.
  return (
    /\b(gets|getting|announces?d?)\b/.test(headline) &&
    SEASON.test(headline) &&
    !sameSeason
  )
}
