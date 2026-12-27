# Magazine logos from Wikimedia Commons

`bun run images:magazines [--dry]` adds a logo to magazines that have none in
`magazine_media` (app migration `0059_magazine_media`). It writes only to a
local database unless `--allow-remote` is passed.

## Source

The Wikidata id of the magazine (`magazine_external_id`) gives the Commons file
(P154). P18 is not used: it is often a photo. A file is written only when
`src/libs/images/magazines/reviewed.ts` lists it for that magazine: look at it
by eye with the name, and leave out a publisher logo, another edition and a
namesake. A logo shared by several editions goes only to the row the Wikidata
item is for. A changed P154 file is reported in `unreviewed.json`, not written.

## Adding a logo

1. Run `bun run images:magazines --dry` and open `unreviewed.json` of that run:
   it lists each magazine with a P154 file that is not accepted yet, with the
   file name.
2. Look at the image next to the magazine name. The file page is
   `https://commons.wikimedia.org/wiki/File:<file name>`.
3. If it is the magazine's own logo, add one line to `REVIEWED_LOGOS` in
   `src/libs/images/magazines/reviewed.ts`:
   `[<magazine id>, '<file name as in unreviewed.json>'], // <magazine name>`.
4. Dry run again, check `rows.json`, then run without `--dry`. Magazines that
   already have a logo are skipped, so each run writes only the new ones.
5. Export each run that wrote rows. The export takes one run and replaces
   `production/`, so copy the folder away before the next export; the ledger is
   shared and its undo removes every loaded logo.

Wikimedia limits image downloads from generic clients (HTTP 429), and its
User-Agent policy asks automated clients for contact details. Look at files in
small batches and stop on a 429.

## Stored values

`src` is the PNG (or original bitmap) Commons serves at the standard 500 px
step, never the SVG. `media_type = 'logo'`, `source = 'wikimedia'`, plus
`license`, `license_url`, `author` (plain text) and `file_page_url`, public
domain files included.

## Runs and production

Each run writes into `.cache/images/magazines/<time>/`: `rows.json`,
`unreviewed.json`, `report.json` and, for a real run, `undo.sql`. The run reads
Wikidata and the Commons API only, and stops on any HTTP error, 429 included.

`bun run images:magazines --export-production <run dir>` writes `load.sql`,
`undo.sql` and `SHA256SUMS` into `.cache/images/magazines/production/`. The
load matches a magazine by id and name, inserts only where it has no logo and
records its rows in `magazine_logos_load_ledger`; the undo removes those only.
