import { describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { useBca } from '../../src/client/BcaProvider'
import { useTelemetryFrame, useTelemetrySelector, useTelemetrySubscription } from '../../src/client/flight/useTelemetry'
import type { HudFrame, ShipFrame } from '@shared/telemetry'
import { bcaApi, fakeTelemetry } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const frame = (speed: number, gear: ShipFrame['gear']): HudFrame => ({ ship: { speed, gear } as unknown as ShipFrame, actor: null })

function setup() {
  const telemetry = fakeTelemetry()
  vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry }))
  return telemetry
}

describe('telemetry hooks', () => {
  it('useTelemetrySelector re-renders once per gear change, not on speed-only frames', () => {
    const telemetry = setup()
    let renders = 0
    function Gear(): React.JSX.Element {
      renders++
      return <p>{useTelemetrySelector((f) => f?.ship?.gear ?? null) ?? 'none'}</p>
    }
    const { container } = render(<Gear />)
    expect(container).toHaveTextContent('none')
    const base = renders
    act(() => telemetry.push(frame(10, 'retracted')))
    expect(renders).toBe(base + 1)
    act(() => telemetry.push(frame(20, 'retracted')))
    act(() => telemetry.push(frame(30, 'retracted')))
    expect(renders).toBe(base + 1)
    act(() => telemetry.push(frame(30, 'deploying')))
    expect(renders).toBe(base + 2)
    expect(container).toHaveTextContent('deploying')
  })

  it('useTelemetrySelector keeps a structurally equal value with a custom compare', () => {
    const telemetry = setup()
    let renders = 0
    const same = (a: { speed: number | null }, b: { speed: number | null }): boolean => a.speed === b.speed
    function Reading(): React.JSX.Element {
      renders++
      return <p>{useTelemetrySelector((f) => ({ speed: f?.ship?.speed ?? null }), same).speed}</p>
    }
    render(<Reading />)
    act(() => telemetry.push(frame(5, 'retracted')))
    const after = renders
    act(() => telemetry.push(frame(5, 'deployed')))
    expect(renders).toBe(after)
  })

  it('useTelemetrySelector follows a new selector when no new frame arrives', () => {
    const telemetry = setup()
    telemetry.push({ ship: { speed: 11, heading: 22 } as unknown as ShipFrame, actor: null })
    function Reading({ field }: { field: 'speed' | 'heading' }): React.JSX.Element {
      return <p>{useTelemetrySelector((f) => f?.ship?.[field] ?? null)}</p>
    }
    const { container, rerender } = render(<Reading field="speed" />)
    expect(container).toHaveTextContent('11')
    rerender(<Reading field="heading" />)
    expect(container).toHaveTextContent('22')
  })

  it('useTelemetryFrame gets the current frame on mount and every frame, without re-rendering', () => {
    const telemetry = setup()
    telemetry.push(frame(1, 'retracted'))
    const seen: (HudFrame | null)[] = []
    let renders = 0
    function Instrument(): null {
      renders++
      useTelemetryFrame((f) => seen.push(f))
      return null
    }
    render(<Instrument />)
    expect(seen).toEqual([frame(1, 'retracted')])
    const base = renders
    act(() => telemetry.push(frame(2, 'retracted')))
    act(() => telemetry.push(null))
    expect(seen).toEqual([frame(1, 'retracted'), frame(2, 'retracted'), null])
    expect(renders).toBe(base)
  })

  it('useTelemetrySubscription holds while mounted and releases on unmount', () => {
    const telemetry = setup()
    function Holder(): null {
      useTelemetrySubscription()
      return null
    }
    const { unmount } = render(<Holder />)
    expect(telemetry.holders).toBe(1)
    expect(telemetry.subscribes).toBe(1)
    unmount()
    expect(telemetry.holders).toBe(0)
    expect(telemetry.unsubscribes).toBe(1)
  })
})
