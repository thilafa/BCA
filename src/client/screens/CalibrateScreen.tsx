import { useCallback, useEffect, useRef, useState } from 'react'
import type { CaptureCrop } from '@shared/protocol'
import { useBca } from '../BcaProvider'
import { cropFromDrag } from '../components/cropRect'
import { messageOf } from '../components/manifest/manifestModel'

export const LAN_CALIBRATE = 'CALIBRATE ON THE PC RUNNING BCA'

const pct = (n: number): string => `${(n * 100).toFixed(2)}%`

/** What a calibration marks: the mobiGlas contract panel, or the FREIGHT MANAGER terminal (Polish 2 §4.1). */
export type CalibrateTarget = 'contract' | 'freight'

const TARGETS: Record<CalibrateTarget, { key: 'crop' | 'freightCrop'; heading: string }> = {
  contract: { key: 'crop', heading: 'CALIBRATE · DRAG A BOX AROUND THE CONTRACT PANEL' },
  freight: { key: 'freightCrop', heading: 'CALIBRATE FREIGHT TERMINAL · DRAG A BOX AROUND THE FREIGHT MANAGER SCREEN' }
}

/**
 * Marks where the contract panel (or the freight terminal) is on a full-frame capture; SAVE stores it as fractions
 * so it holds at any resolution.
 */
export function CalibrateScreen({ onBack, target = 'contract' }: { onBack: () => void; target?: CalibrateTarget }): React.JSX.Element {
  const { local, settings, capturePreview, updateSettings } = useBca()
  const { key, heading } = TARGETS[target]
  const [frame, setFrame] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [crop, setCrop] = useState<CaptureCrop | null>(settings?.capture[key] ?? null)
  const [saving, setSaving] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const anchor = useRef<{ x: number; y: number } | null>(null)

  const capture = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      setFrame(await capturePreview())
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setLoading(false)
    }
  }, [capturePreview])

  // a LAN device never gets a screenshot: do not ask
  useEffect(() => {
    if (local) void capture()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount
  }, [local])

  const drag = (e: React.PointerEvent, finish: boolean): void => {
    const from = anchor.current
    if (!from || !stage.current) return
    const next = cropFromDrag(from, { x: e.clientX, y: e.clientY }, stage.current.getBoundingClientRect())
    if (next) setCrop(next)
    if (finish) anchor.current = null
  }

  const save = async (value: CaptureCrop): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      await updateSettings({ capture: { [key]: value } })
      onBack()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="panel calibrate" aria-label="CALIBRATE">
      <h2 className="label">{heading}</h2>
      {!local ? (
        <p className="amber" role="status">
          {LAN_CALIBRATE}
        </p>
      ) : (
        <>
          <div
            ref={stage}
            className="calibrate-stage"
            data-testid="calibrate-stage"
            onPointerDown={(e) => {
              // a crop is only drawn on a frame: the empty stage has nothing to mark
              if (!frame) return
              anchor.current = { x: e.clientX, y: e.clientY }
              e.currentTarget.setPointerCapture?.(e.pointerId)
            }}
            onPointerMove={(e) => drag(e, false)}
            onPointerUp={(e) => drag(e, true)}
            onPointerCancel={() => (anchor.current = null)}
          >
            {frame ? <img src={frame} alt="Game frame" draggable={false} /> : <p className="label">{loading ? 'CAPTURING…' : 'NO PREVIEW'}</p>}
            {frame && crop && (
              <div
                className="crop-box"
                data-testid="crop-box"
                style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }}
              />
            )}
          </div>
          <p className="label mono" data-testid="crop-readout">
            {crop ? `CROP ${Math.round(crop.x * 100)}%, ${Math.round(crop.y * 100)}% · ${Math.round(crop.w * 100)} × ${Math.round(crop.h * 100)}%` : 'NO CROP SET'}
          </p>
        </>
      )}
      {error && (
        <p role="alert" className="amber">
          {error}
        </p>
      )}
      <div className="calibrate-actions">
        {local && (
          <>
            <button
              type="button"
              className="touch-target primary"
              disabled={saving || crop === null || frame === null}
              onClick={() => {
                if (crop) void save(crop)
              }}
            >
              SAVE
            </button>
            <button type="button" className="touch-target" disabled={loading} onClick={() => void capture()}>
              CAPTURE AGAIN
            </button>
          </>
        )}
        <button type="button" className="touch-target" onClick={onBack}>
          BACK TO SETTINGS
        </button>
      </div>
    </section>
  )
}
