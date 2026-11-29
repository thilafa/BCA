import { useEffect, useRef } from 'react'
import { useBca } from '../BcaProvider'
import { playShutter } from '../shutter'

/**
 * Plays the camera-shutter sound each time the PC takes a capture (spec 2026-11-29 §3.2): in this PC's window only,
 * never on a tablet, and only with CAPTURE SOUND on. Captures taken before the window opened make no sound.
 */
export function CaptureShutter(): null {
  const { captures, local, settings } = useBca()
  const on = local && settings?.capture.shutterSound === true
  const heard = useRef(captures)
  useEffect(() => {
    if (captures === heard.current) return
    heard.current = captures
    if (on) playShutter()
  }, [captures, on])
  return null
}
