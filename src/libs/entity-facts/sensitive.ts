/**
 * Values that would reveal religion, politics, activism, health, ethnicity,
 * orientation, sex life or a criminal record of a real person. Never stored
 * for staff or artists; fictional characters are not filtered.
 */
const PATTERNS: Record<string, RegExp[]> = {
  occupation: [
    /religio|\bpriest\b|\bclergy|\bpastor\b|\bpreacher\b|missionary/i,
    /\bchurch\b|\bdeacon\b|\btheologian\b|\bmonk\b|\bnun\b|\brabbi\b|\bimam\b/i,
    /shaman|\boracle\b|\bpsychic\b|^minister$/i,
    /politician|member of parliament|union representative|labou?r leader/i,
    /activist|suffragist|human rights|environmentalist|pacifist/i,
    /revolutionary|social reformer/i,
    /\bdrag (queen|king)\b|\bAV\b|porn|erotic|\bnude\b|fetish/i,
    /stripper|exotic dancer|sex (worker|offender)/i,
    /perpetrator|slave driver|yakuza|criminal/i,
  ],
  award: [/party badge|\bGLAAD\b|lambda literary/i],
  education: [/jewish|hebrew|yeshiva|madrasa|theolog|disabilit|\bdeaf\b/i],
}

export const isSensitiveFact = (kind: string, value: string): boolean =>
  PATTERNS[kind]?.some((pattern) => pattern.test(value)) ?? false
