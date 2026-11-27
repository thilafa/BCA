// The first map open without a freeze (Polish 1 §5): the idle-time mount behind LOADING MAP…, the
// shared chunk preload, and the shader warm-up before the first frame.
import { useThree } from '@react-three/fiber'
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { act, render, screen } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// the scene itself is not under test here: a stand-in for the chunk
const chunk = vi.hoisted(() => ({ loads: 0 }))
vi.mock('../../../src/client/components/map/MapCanvas', async (orig) => {
  chunk.loads++
  const real = await orig<typeof import('../../../src/client/components/map/MapCanvas')>()
  return { ...real, default: () => <div data-testid="scene">SCENE</div> }
})

const { LazyMapCanvas, preloadMapCanvas, shouldPreloadMap, whenIdle } = await import('../../../src/client/components/map/LazyMapCanvas')
const { ShaderWarmup } = await import('../../../src/client/components/map/MapCanvas')

const idle = globalThis as { requestIdleCallback?: unknown; cancelIdleCallback?: unknown }
afterEach(() => {
  delete idle.requestIdleCallback
  delete idle.cancelIdleCallback
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('LazyMapCanvas', () => {
  it('shows LOADING MAP… and mounts the scene only once the browser is idle', async () => {
    let fire: (() => void) | null = null
    idle.requestIdleCallback = vi.fn((cb: () => void, o: { timeout: number }) => {
      fire = cb
      expect(o.timeout).toBeGreaterThan(0)
      return 7
    })
    idle.cancelIdleCallback = vi.fn()
    render(<LazyMapCanvas model={{ markers: [], bodies: [], routeSegments: [], exits: [], unplaced: [], bounds: { min: [0, 0, 0], max: [0, 0, 0] } }} view={{ mode: 'all' }} />)
    expect(screen.getByRole('status')).toHaveTextContent('LOADING MAP…')
    expect(screen.queryByTestId('scene')).toBeNull()
    expect(fire).not.toBeNull()
    act(() => fire!())
    expect(await screen.findByTestId('scene')).toBeInTheDocument()
  })

  it('the app-start preload and the mount share one chunk load', async () => {
    const a = preloadMapCanvas()
    expect(preloadMapCanvas()).toBe(a)
    await a
    expect(chunk.loads).toBe(1)
  })
})

describe('shouldPreloadMap (M7)', () => {
  it('preloads on a device with a mouse or trackpad and WebGL; a touch-only tablet loads the map when Route opens', () => {
    const webgl = vi.fn(() => true)
    expect(shouldPreloadMap(true, webgl)).toBe(true)
    expect(shouldPreloadMap(false, webgl)).toBe(false)
    // no WebGL probe on a touch-only device, and no preload without WebGL
    expect(webgl).toHaveBeenCalledTimes(1)
    expect(shouldPreloadMap(true, () => false)).toBe(false)
  })
})

describe('whenIdle', () => {
  it('waits for an idle moment with a timeout, and can be cancelled', () => {
    const cancel = vi.fn()
    idle.requestIdleCallback = vi.fn(() => 3)
    idle.cancelIdleCallback = cancel
    const stop = whenIdle(() => {}, 900)
    expect(idle.requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: 900 })
    stop()
    expect(cancel).toHaveBeenCalledWith(3)
  })

  it('falls back to the next task where the browser has no requestIdleCallback', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const fn = vi.fn()
    whenIdle(fn)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(fn).toHaveBeenCalledTimes(1)
    const later = vi.fn()
    whenIdle(later)()
    vi.advanceTimersByTime(10)
    expect(later).not.toHaveBeenCalled()
  })
})

describe('ShaderWarmup', () => {
  const settle = () => ReactThreeTestRenderer.act(async () => void (await new Promise((r) => setTimeout(r, 0))))
  /** hands the renderer to `patch` before the warm-up's own timer runs */
  function Patch({ patch }: { patch: (gl: { compileAsync?: unknown }) => void }): null {
    const gl = useThree((s) => s.gl)
    useLayoutEffect(() => {
      patch(gl as unknown as { compileAsync?: unknown })
    }, [gl, patch])
    return null
  }

  it('compiles the scene with compileAsync before the first frame, and is warm once it resolves', async () => {
    let resolve: () => void = () => {}
    const compile = vi.fn(() => new Promise<void>((r) => (resolve = r)))
    const onWarm = vi.fn()
    const r = await ReactThreeTestRenderer.create(
      <>
        <Patch patch={(gl) => (gl.compileAsync = compile)} />
        <mesh>
          <meshStandardMaterial />
        </mesh>
        <ShaderWarmup warm={false} onWarm={onWarm} />
      </>
    )
    await settle()
    expect(compile).toHaveBeenCalledTimes(1)
    const [scene] = compile.mock.calls[0]! as unknown as [{ children: unknown[] }]
    expect(scene.children.length).toBeGreaterThan(0)
    expect(onWarm).not.toHaveBeenCalled()
    await ReactThreeTestRenderer.act(async () => resolve())
    expect(onWarm).toHaveBeenCalledTimes(1)
    await r.unmount()
  })

  it('without compileAsync (an older renderer) the scene is warm at once; a failed compile is warm too', async () => {
    for (const compileAsync of [undefined, () => Promise.reject(new Error('context lost'))]) {
      const onWarm = vi.fn()
      const r = await ReactThreeTestRenderer.create(
        <>
          <Patch patch={(gl) => (gl.compileAsync = compileAsync)} />
          <ShaderWarmup warm={false} onWarm={onWarm} />
        </>
      )
      await settle()
      expect(onWarm).toHaveBeenCalledTimes(1)
      await r.unmount()
    }
  })
})

