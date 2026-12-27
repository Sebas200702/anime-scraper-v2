/** SQL that removes exactly the logo rows one run wrote. */
export const quote = (value: string) => `'${value.replace(/'/g, "''")}'`

export const undoSql = (rows: { producerId: number; src: string }[]): string =>
  rows.length
    ? `BEGIN;\n${rows
        .map(
          (r) =>
            `DELETE FROM producer_media WHERE producer_id = ${Math.trunc(r.producerId)} AND media_type = 'logo' AND source = 'tmdb' AND src = ${quote(r.src)};`
        )
        .join('\n')}\nCOMMIT;\n`
    : '-- nothing\n'
