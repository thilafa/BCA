/**
 * A quiet camera-shutter "tch-tch" made with Web Audio (spec 2026-11-29 §3.2, owner's sound brief): two short
 * mechanical clicks, the shutter opening then closing. Each click is a few milliseconds of band-passed noise with a
 * small pitch-dropping blip under it, and a short decay: no long noise tail. There is no audio file.
 */

/** the whole sound's peak level, as a fraction of full scale; the one value to tune it louder or softer */
export const SHUTTER_VOLUME = 0.15
/** the gap between the opening and the closing click */
export const SHUTTER_GAP_SECONDS = 0.065
/** one click's length */
const CLICK_SECONDS = 0.02
/** the gap between now and the first click, so nothing is scheduled in the past */
const LEAD = 0.005
/** the closing click is a little softer than the opening one */
const CLOSE_LEVEL = 0.7
const SILENT = 0.0001

/** one click: a burst of band-passed noise with a short blip under it, both decaying within CLICK_SECONDS */
function click(ctx: AudioContext, out: AudioNode, at: number, level: number): void {
  const end = at + CLICK_SECONDS
  const length = Math.ceil(ctx.sampleRate * CLICK_SECONDS)
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
  const noise = ctx.createBufferSource()
  noise.buffer = buffer
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.setValueAtTime(3500, at)
  filter.Q.setValueAtTime(1.2, at)
  const noiseGain = ctx.createGain()
  noiseGain.gain.setValueAtTime(level, at)
  noiseGain.gain.exponentialRampToValueAtTime(SILENT, end)
  noise.connect(filter)
  filter.connect(noiseGain)
  noiseGain.connect(out)
  noise.start(at)
  noise.stop(end)

  const blip = ctx.createOscillator()
  blip.type = 'triangle'
  blip.frequency.setValueAtTime(1800, at)
  blip.frequency.exponentialRampToValueAtTime(400, at + CLICK_SECONDS / 2)
  const blipGain = ctx.createGain()
  blipGain.gain.setValueAtTime(level * 0.5, at)
  blipGain.gain.exponentialRampToValueAtTime(SILENT, at + CLICK_SECONDS / 2)
  blip.connect(blipGain)
  blipGain.connect(out)
  blip.start(at)
  blip.stop(at + CLICK_SECONDS / 2)
}

function schedule(ctx: AudioContext): void {
  const at = ctx.currentTime + LEAD
  const out = ctx.createGain()
  // every part's level is relative to 1; this gain is the sound's volume
  out.gain.setValueAtTime(SHUTTER_VOLUME, at)
  out.connect(ctx.destination)
  click(ctx, out, at, 1)
  click(ctx, out, at + SHUTTER_GAP_SECONDS, CLOSE_LEVEL)
}

/**
 * Returns the function that plays the shutter. The AudioContext is made on the first play, without a user gesture:
 * BCA's window allows that (autoplayPolicy in src/main/index.ts); a context that still starts suspended is resumed
 * and plays once it runs. Without Web Audio, or when it fails, nothing plays and nothing throws.
 */
export function createShutter(makeContext: () => AudioContext | null): () => void {
  let ctx: AudioContext | null = null
  return () => {
    try {
      ctx ??= makeContext()
      if (!ctx) return
      const audio = ctx
      if (audio.state === 'suspended') {
        audio
          .resume()
          .then(() => schedule(audio))
          .catch(() => undefined)
      } else {
        schedule(audio)
      }
    } catch {
      // a missing audio device must never break the window
    }
  }
}

/** this window's shutter */
export const playShutter = createShutter(() => (typeof AudioContext === 'undefined' ? null : new AudioContext()))
