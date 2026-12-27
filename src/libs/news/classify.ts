/** Tipo de historia a partir del titular. Gana la primera regla que encaja. */
import type { NewsStoryType } from '../../types/news.js'

const RULES: [NewsStoryType, RegExp][] = [
  [
    'obituary',
    /\b(dies|died|passes away|passed away|in memoriam|obituary)\b|\b(fallece|falleci[oó]|muere|muri[oó])(?![a-záéíóú])/i,
  ],
  ['interview', /\b(interview|entrevista)\b|\bq ?& ?a\b/i],
  // Contenido editorial: no es un hecho fechable.
  [
    'other',
    /\b(review|reseña|ranking|recap|where to|what chapter|how to|explained|top \d+|best|to watch|\d+ more)\b/i,
  ],
  [
    'industry',
    /\b(sales|circulation|copies|lawsuit|court|arrest(ed|s)?|police|piracy|pirate|acqui(res?|red|sition)|revenue|earnings|layoffs|bankrupt\w*|licens(es|ed)|establishes|subsidiary|capital (alliance|tie-up)|box office|demanda|arrestad[oa]|ventas|taquilla|recaud\w+)\b/i,
  ],
  // Una producción nueva pesa más que el video o la fecha que la acompañan.
  [
    'announcement',
    /\b(final season|in production|greenlit|sequel|(season( \d+)?|anime|film|movie) (announced|confirmed)|launch(es|ed)?\b.{0,60}\bmanga|(gets?|getting|announces?|announced|confirms?|confirmed|reveals?)\b.{0,40}\b(anime|season|film|movie|adaptation|series|remake)|tendrá (anime|temporada|película)|confirma (nueva temporada|temporada|anime|película|secuela)|anuncia (anime|temporada|película|secuela))\b/i,
  ],
  [
    'trailer',
    /\b(trailer|tráiler|promo(tional)? video|pv)\b|\bteaser\b(?! (visual|art|image|poster))|\bavance\b/i,
  ],
  [
    'date',
    /\b(premieres?|premiere date|release date|debuts?|opens|launch(es)?|slated|delayed|postponed|arrives|estrena|estreno|llegará|fecha)(?![a-z])|\b(january|february|march|april|june|july|august|september|october|november|december|winter|spring|summer|fall) 20\d\d\b/i,
  ],
  [
    'music',
    /\b(theme songs?|(opening|ending) (theme|song|video|sequence)|insert song|music video|soundtrack|album|single)\b|\btema (de )?(apertura|cierre|musical)\b/i,
  ],
  ['cast', /\b(casts?|joins|voice actors?|reparto|elenco|staff)\b/i],
  [
    'announcement',
    /\b(announces?|announced|gets|reveals?|confirms?|unveils?|anuncia|confirma|revela)\b/i,
  ],
]

export const classify = (title: string): NewsStoryType =>
  RULES.find(([, rule]) => rule.test(title))?.[0] ?? 'other'
