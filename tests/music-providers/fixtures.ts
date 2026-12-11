import type { MusicLookup } from '../../src/libs/music-providers/types.js'

export const lookup = (overrides: Partial<MusicLookup> = {}): MusicLookup => ({
  musicId: 7,
  animeMalId: 1,
  title: 'Tank!',
  type: 'OP',
  sequence: 1,
  artists: ['The Seatbelts'],
  ...overrides,
})

/** `api.animethemes.moe/anime?include=...` shape. */
export const restAnime = (
  themes: Array<{
    id: number
    type: string
    sequence: number | null
    title: string
    entryId: number
    version?: number
    videoId: number
    resolution?: number
  }>
) => ({
  anime: [
    {
      slug: 'cowboy_bebop',
      resources: [
        {
          site: 'MyAnimeList',
          external_id: 1,
          link: 'https://myanimelist.net/anime/1',
        },
      ],
      animethemes: themes.map((t) => ({
        id: t.id,
        type: t.type,
        sequence: t.sequence,
        song: { title: t.title },
        animethemeentries: [
          {
            id: t.entryId,
            version: t.version ?? 1,
            videos: [
              {
                id: t.videoId,
                basename: `Bebop-${t.type}${t.sequence ?? ''}.webm`,
                resolution: t.resolution ?? 1080,
                audio: { basename: `Bebop-${t.type}${t.sequence ?? ''}.ogg` },
              },
            ],
          },
        ],
      })),
    },
  ],
})

/** `graphql.animethemes.moe` `findAnimeByExternalSite` shape. */
export const graphqlAnime = (
  themes: Array<{
    id: number
    type: string
    sequence: number | null
    title: string
    entryId: number
    videoId: number
  }>
) => ({
  data: {
    findAnimeByExternalSite: [
      {
        slug: 'cowboy_bebop',
        resources: {
          edges: [
            {
              node: {
                site: 'MAL',
                externalId: 1,
                link: 'https://myanimelist.net/anime/1',
              },
            },
          ],
        },
        animethemes: themes.map((t) => ({
          id: t.id,
          type: t.type,
          sequence: t.sequence,
          song: { title: { romaji: t.title, native: null } },
          animethemeentries: [
            {
              id: t.entryId,
              version: 1,
              videos: {
                edges: [
                  {
                    node: {
                      id: t.videoId,
                      basename: `Bebop-${t.type}.webm`,
                      resolution: 720,
                      audio: { basename: `Bebop-${t.type}.ogg` },
                    },
                  },
                ],
              },
            },
          ],
        })),
      },
    ],
  },
})

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
