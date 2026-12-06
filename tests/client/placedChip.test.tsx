import ReactThreeTestRenderer from '@react-three/test-renderer'
import { useEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { usePlacedChip } from '../../src/client/components/hold/HoldMarks'

// RK-R14: a placed chip (FRONT, RAMP, a pad's destination) reads its size from the layout once it is mounted, and
// again only when its text changes: 16 pad chips on the Hull B must not force a layout each per frame on the tablet.

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

/** a chip element whose size reads are counted */
function countedChip(): { el: HTMLElement; reads: () => number } {
  const el = document.createElement('span')
  let n = 0
  Object.defineProperty(el, 'offsetWidth', { get: () => (n++, 80) })
  Object.defineProperty(el, 'offsetHeight', { get: () => (n++, 20) })
  return { el, reads: () => n }
}

function Probe({ el, text }: { el: HTMLElement; text: string }): null {
  const mounted = usePlacedChip([0, 0, 0], [0, 1, 0], text)
  useEffect(() => {
    mounted(el)
    return () => mounted(null)
  }, [el, mounted])
  return null
}

describe('usePlacedChip', () => {
  it('reads the chip size once across several frames, and again only when its text changes', async () => {
    const chip = countedChip()
    const r = await ReactThreeTestRenderer.create(<Probe el={chip.el} text="A · Seraphim Station" />)
    await r.advanceFrames(5, 1 / 60)
    expect(chip.reads()).toBe(2)
    expect(chip.el.style.transform).toMatch(/^translate\(/)
    await r.update(<Probe el={chip.el} text="MIXED" />)
    await r.advanceFrames(5, 1 / 60)
    expect(chip.reads()).toBe(4)
  })
})
