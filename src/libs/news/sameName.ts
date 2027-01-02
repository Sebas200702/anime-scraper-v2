/** One name both headlines carry: a new episode, or a new project. */
import { norm, tokens } from './titles.js'
import { quotedIn } from './work.js'

const EPISODE_NAME =
  /\bepisode ['‘"“](.{2,80}?)['’"”](?=\s|$)|(?:^|\s)['‘"“]([^'‘’"“”]{2,80})['’"”] episode\b/gi
const NEW_EPISODE = /\bnew\b.*\bepisode\b/i

const episodes = (title: string) =>
  [...title.matchAll(EPISODE_NAME)].map((m) => norm(m[1] ?? m[2]!))

/** The episode one headline quotes is written in the other. */
const carries = (a: string, b: string) =>
  episodes(a).some(
    (name) => tokens(name).length >= 2 && ` ${norm(b)} `.includes(` ${name} `)
  )

export const sameEpisode = (a: string, b: string): boolean =>
  NEW_EPISODE.test(a) && NEW_EPISODE.test(b) && (carries(a, b) || carries(b, a))

const AROUND = new Set(['new', 'next', 'project', 'anime'])

const projects = (title: string) =>
  /\bproject\b/i.test(title) && /\bannounc/i.test(title)
    ? quotedIn(title).map((q) =>
        norm(q)
          .split(' ')
          .filter((t) => !AROUND.has(t))
          .join(' ')
      )
    : []

/** "New 'X' Project" and "'Next X Project'": linked entries may differ. */
export const sameProject = (a: string, b: string): boolean => {
  const other = projects(b)
  return projects(a).some((name) => !!name && other.includes(name))
}
