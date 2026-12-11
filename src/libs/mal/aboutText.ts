import * as cheerio from 'cheerio'

/**
 * Convierte un fragmento HTML de MAL en texto plano: `<br>` pasa a salto de
 * línea, las etiquetas se pierden y las entidades se decodifican. Tres saltos
 * o más se colapsan en un párrafo en blanco.
 */
export const htmlFragmentToText = (fragment: string): string => {
  // Los saltos crudos del HTML son espacio; solo `<br>` parte líneas.
  const $ = cheerio.load(
    `<div id="root">${fragment.replace(/\r?\n/g, ' ')}</div>`
  )
  $('br').replaceWith('\n')
  return $('#root')
    .text()
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Biografía del staff: bloque `div.people-informantion-more` ("More:") de
 * `/people/{id}`. `null` cuando falta o está vacío.
 */
export const parsePeopleAbout = (html: string): string | null => {
  const $ = cheerio.load(html)
  const block = $('div.people-informantion-more').first()
  if (block.length === 0) return null
  const text = htmlFragmentToText(block.html() ?? '')
  return text.length > 0 ? text : null
}

/**
 * Biografía del personaje: el texto suelto que MAL pone entre el `<h2>` con el
 * nombre y el primer bloque (`<div>`: anuncio o "Voice Actors") de
 * `/character/{id}`. `null` cuando no hay.
 */
export const parseCharacterAbout = (html: string): string | null => {
  const heading =
    /<h2[^>]*class="[^"]*normal_header[^"]*"[^>]*>[\s\S]*?<\/h2>/i.exec(html)
  if (!heading) return null
  const rest = html.slice(heading.index + heading[0].length)
  const end = rest.search(/<div[\s>]/i)
  const text = htmlFragmentToText(end === -1 ? rest : rest.slice(0, end))
  return text.length > 0 ? text : null
}

/**
 * Biografía de la API v2 (`fields=biography`): HTML con `<br />`, entidades y
 * BBCode (`[url=..]texto[/url]`, `[b]`, `[spoiler]`…). Devuelve el mismo texto
 * plano que `parseCharacterAbout`; `null` si queda vacío.
 */
export const apiBiographyToText = (
  biography: string | null | undefined
): string | null => {
  if (!biography) return null
  const text = htmlFragmentToText(biography)
    .replace(/\[url=[^\]]*\]([\s\S]*?)\[\/url\]/gi, '$1')
    .replace(/\[\/?[a-z]+(?:=[^\]]*)?\]/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text.length > 0 ? text : null
}
