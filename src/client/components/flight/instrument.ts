// What the instruments share: the prototype's SVG geometry helpers, DOM writes outside React and the eased
// motion of a tape (docs/design/flight-hud/prototype.html, the `instruments` section of its script).

/** Two decimals, as the prototype rounds every coordinate. */
export const f = (n: number): number => Math.round(n * 100) / 100

/** The point at `r` from (cx, cy) at `a` degrees clockwise from the top. */
export function P(cx: number, cy: number, r: number, a: number): [number, number] {
  const t = (a * Math.PI) / 180
  return [f(cx + r * Math.sin(t)), f(cy - r * Math.cos(t))]
}

/** An arc path from `a0` to `a1` degrees. */
export function arc(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const p = P(cx, cy, r, a0)
  const g = P(cx, cy, r, a1)
  return `M${p[0]} ${p[1]}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${g[0]} ${g[1]}`
}

/**
 * Replaces the text of an element React rendered with a single string child. The text node stays the one React
 * knows, so a later React render (whose string never changes) leaves the written value alone.
 */
export function writeText(el: Element | null, text: string): void {
  const node = el?.firstChild
  if (node) node.nodeValue = text
}

export const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * A value that eases towards its target like the prototype's needle (a fifth of the distance every 50 ms) and
 * calls `apply` with each step. The first value after `clear()` lands at once; with reduced motion, or without
 * animation frames, every value does. `wrap` eases a circular value (degrees) by the shortest way round.
 */
export class Eased {
  private current: number | null = null
  private target = 0
  private raf = 0
  private at = 0

  constructor(
    private readonly apply: (v: number) => void,
    private readonly wrap: number | null = null
  ) {}

  set(v: number): void {
    this.target = v
    if (this.current === null || reducedMotion() || typeof requestAnimationFrame !== 'function') {
      this.stop()
      this.current = v
      this.apply(v)
      return
    }
    if (this.raf === 0) {
      this.at = performance.now()
      this.raf = requestAnimationFrame(this.tick)
    }
  }

  /** Forgets the position: the next value is shown at once (the reading was unavailable). */
  clear(): void {
    this.stop()
    this.current = null
  }

  dispose(): void {
    this.stop()
  }

  private stop(): void {
    if (this.raf !== 0) cancelAnimationFrame(this.raf)
    this.raf = 0
  }

  private readonly tick = (now: number): void => {
    this.raf = 0
    const cur = this.current ?? this.target
    let d = this.target - cur
    if (this.wrap !== null) d = ((((d + this.wrap / 2) % this.wrap) + this.wrap) % this.wrap) - this.wrap / 2
    if (Math.abs(d) < 0.05) {
      this.current = this.target
      this.apply(this.target)
      return
    }
    const k = 1 - Math.pow(0.8, Math.max(0, now - this.at) / 50)
    this.at = now
    let next = cur + d * k
    if (this.wrap !== null) next = ((next % this.wrap) + this.wrap) % this.wrap
    this.current = next
    this.apply(next)
    this.raf = requestAnimationFrame(this.tick)
  }
}
