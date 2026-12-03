// The hold camera shared by every screen (the PC, tablets, the overlay): only its direction, never its distance.

/** Unit vector from the hold towards the camera. */
export type CameraDirection = [number, number, number]

/**
 * the most a direction may point straight up or down (about 0.26° off the vertical): the orbit controls and fitCamera
 * cannot look along the vertical itself
 */
const MAX_Y = 0.99999

/**
 * A client's direction as a unit vector; null when it is not three finite numbers or has no length. A direction
 * closer to the vertical than MAX_Y is tilted down to it (keeping its heading; straight up or down faces +z).
 */
export function normalizeDirection(v: unknown): CameraDirection | null {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  const [x, y, z] = v as CameraDirection
  const length = Math.hypot(x, y, z)
  if (length === 0 || !Number.isFinite(length)) return null
  const unit: CameraDirection = [x / length, y / length, z / length]
  if (Math.abs(unit[1]) <= MAX_Y) return unit
  const clampedY = Math.sign(unit[1]) * MAX_Y
  const horizontal = Math.sqrt(1 - MAX_Y * MAX_Y)
  const h = Math.hypot(unit[0], unit[2])
  return h === 0 ? [0, clampedY, horizontal] : [(unit[0] / h) * horizontal, clampedY, (unit[2] / h) * horizontal]
}

/** Two unit directions within `degrees` of each other (default 1). */
export function sameDirection(a: CameraDirection, b: CameraDirection, degrees = 1): boolean {
  const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
  return Math.acos(dot) <= (degrees * Math.PI) / 180
}
