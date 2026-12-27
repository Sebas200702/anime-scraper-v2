/** SQL that removes exactly the logo rows one run wrote. */
export const quote = (value: string | null) =>
  value === null ? 'NULL' : `'${value.replace(/'/g, "''")}'`

export const undoSql = (rows: { magazineId: number; src: string }[]): string =>
  rows.length
    ? `BEGIN;\n${rows
        .map(
          (r) =>
            `DELETE FROM magazine_media WHERE magazine_id = ${Math.trunc(r.magazineId)} AND media_type = 'logo' AND source = 'wikimedia' AND src = ${quote(r.src)};`
        )
        .join('\n')}\nCOMMIT;\n`
    : '-- nothing\n'
