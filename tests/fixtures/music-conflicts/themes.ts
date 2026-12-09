/** Temas sintéticos de AnimeThemes (forma de `pageProps.anime.themes`). */
export const theme = (
  id: number,
  type: string,
  sequence: number | null,
  title = `song-${id}`
) => ({
  type,
  sequence,
  group: null,
  id,
  anime: { images: [], slug: 'x' },
  song: { title, performances: [] },
  entries: [],
})

export const animeThemesPayload = (
  themes: ReturnType<typeof theme>[],
  malId = 777
) => ({
  pageProps: {
    anime: {
      slug: 'sample_show',
      resources: [
        { site: 'MyAnimeList', link: `https://myanimelist.net/anime/${malId}` },
      ],
      themes,
    },
  },
})
