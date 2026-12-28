/** Licences by a publisher and a studio's business: headline forms only. */
const PUBLISHER =
  '(Seven Seas|Yen Press|VIZ Media|Kodansha USA|J-Novel Club|Square Enix|Dark Horse|One Peace Books|Titan Manga|Denpa)'
const LICENSE = new RegExp(
  `^${PUBLISHER}(?: Entertainment)? (?:licen[cs]es|announces licen[cs]es? for) (.{2,120}?)(?: manga| light novels?| novels?| webtoon)?(?: series)?(?:,| and| &)?(?: \\d+ more .*)?$`,
  'i'
)
const BUSINESS =
  /^(.{2,60}?) (?:establishes|acquires|invests in|merges with|files for bankruptcy|forms (?:capital|business) (?:alliance|tie-up)|to acquire|becomes? .{0,40}subsidiary)\b/i
const STUDIO =
  /\b(studios?|animation|pictures|mappa|toei|aniplex|kadokawa|bones|madhouse|ufotable|cloverworks|sunrise|trigger|shaft|olm|bandai namco|production i\.g|science saru|wit)\b/i

export const licenseOf = (title: string) => {
  const hit = LICENSE.exec(title)
  return hit ? { licensor: hit[1]!, work: hit[2]! } : undefined
}

export const businessOf = (title: string): string | undefined => {
  const name = BUSINESS.exec(title)?.[1]
  return name && STUDIO.test(name) ? name : undefined
}
