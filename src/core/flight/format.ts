/** What a window shows for a reading the game did not send. */
export const NONE = '—'

/** Compass heading as three digits, 0..359 (360 wraps to 000). */
export function fmtHeading(deg: number | null): string {
  if (deg === null) return NONE
  const d = ((Math.round(deg) % 360) + 360) % 360
  return `${String(d).padStart(3, '0')}°`
}

/** Rounded integer with a space between thousands groups. */
export function fmtGrouped(n: number | null): string {
  if (n === null) return NONE
  const r = Math.round(n)
  const digits = String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return r < 0 ? `-${digits}` : digits
}

/** Fixed decimals; a value that rounds to zero carries no sign. */
export function fmtFixed(n: number | null, digits: number): string {
  if (n === null) return NONE
  const s = n.toFixed(digits)
  return Number(s) === 0 ? s.replace('-', '') : s
}

export function fmtSigned(n: number | null, digits = 1): string {
  if (n === null) return NONE
  const s = fmtFixed(n, digits)
  return Number(s) > 0 ? `+${s}` : s
}

export function fmtPercent(ratio: number | null): string {
  if (ratio === null) return NONE
  return `${Math.round(ratio * 100)}%`
}

/** A time left as `m:ss` (75 → `1:15`). */
export function fmtEta(seconds: number | null): string {
  if (seconds === null) return NONE
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export type MeterLevel = 'ok' | 'low' | 'critical'

/** Meter colour band: low under 25 %, critical under 10 %. */
export function meterLevel(ratio: number | null): MeterLevel | null {
  if (ratio === null) return null
  if (ratio < 0.1) return 'critical'
  if (ratio < 0.25) return 'low'
  return 'ok'
}

/** True when a shield face is under half. */
export function faceLow(ratio: number | null): boolean {
  return ratio !== null && ratio < 0.5
}
