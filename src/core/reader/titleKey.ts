import { normalize } from '../data/match'

/** the rank suffix of a title, "| Senior - L"; OCR often cuts or misreads it, so it never decides a match */
const RANK_SUFFIX = /\s*\|\s*(?:trainee|rookie|junior|member|experienced|senior|expert|master)\b[^|>]*$/i

/** A contract title as matched: normalized, its rank suffix aside. */
export const titleKey = (title: string): string => normalize(title.replace(RANK_SUFFIX, ''))
