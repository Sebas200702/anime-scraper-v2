/** Takes back what the journal says was added, if it is still as added. */
import { COLUMNS, JOURNAL } from './sqlBase.js'

const from = (target: string) =>
  `FROM ${JOURNAL} j WHERE j.target = '${target}'`

export const undoSql = (): string =>
  [
    '\\set ON_ERROR_STOP on',
    'BEGIN;',
    ...Object.keys(COLUMNS).map(
      (column) =>
        `UPDATE artist a SET ${column} = NULL ${from('column')} AND j.key = '${column}'
  AND a.id = j.artist_id AND a.${column}::text = j.value;`
    ),
    `DELETE FROM artist_external_ids e USING ${JOURNAL} j WHERE j.target = 'mbid'
  AND j.key = 'row' AND e.artist_id = j.artist_id AND e.musicbrainz_id = j.value
  AND jsonb_strip_nulls(to_jsonb(e)
    - ARRAY['artist_id', 'musicbrainz_id', 'created_at', 'updated_at']) = '{}';`,
    `UPDATE artist_external_ids e SET musicbrainz_id = NULL ${from('mbid')}
  AND e.artist_id = j.artist_id AND e.musicbrainz_id = j.value;`,
    `DELETE FROM artist_fact f USING ${JOURNAL} j WHERE j.target = 'fact'
  AND f.artist_id = j.artist_id AND f.kind || '|' || f.value = j.key
  AND f.source IN ('wikidata', 'musicbrainz');`,
    `DELETE FROM artist_external_link l USING ${JOURNAL} j WHERE j.target = 'link'
  AND l.artist_id = j.artist_id AND l.url = j.key AND l.source = 'musicbrainz';`,
    `DELETE FROM artist_member m USING ${JOURNAL} j WHERE j.target = 'member'
  AND m.group_id = j.artist_id AND m.member_id::text = j.key
  AND m.source = 'musicbrainz';`,
    `DROP TABLE ${JOURNAL};`,
    'COMMIT;',
    '',
  ].join('\n')
