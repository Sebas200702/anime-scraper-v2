/** Television channels a sentence says the series airs on. */
const CHANNELS =
  /\b(Tokyo MX|BS11|BS12|BS-TBS|BS Asahi|BS Fuji|BS Nittele|BS NTV|Fuji TV|TV Tokyo|TV Asahi|TV Aichi|TV Osaka|Nippon TV|NHK(?: E| G| General| Educational)?|MBS|CBC|ABC TV|KBS Kyoto|Sun TV|Gunma TV|Tochigi TV|Me-Television|Chiba TV|TV Saitama|TV Kanagawa|AT-X|Animax|WOWOW|Yomiuri TV|TBS)(?![\w-]*-)/g
const AIRS =
  /\b(premi[eè]res?d?|airs?|airing|aired|broadcasts?|broadcasting|debuts?)\b/i

export const channelsIn = (sentence: string): string[] =>
  AIRS.test(sentence)
    ? [...new Set([...sentence.matchAll(CHANNELS)].map(([, name]) => name!))]
    : []
