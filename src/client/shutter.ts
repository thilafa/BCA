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

/**
 * one click: a burst of band-passed noise with a short blip under it, both decaying within CLICK_SECONDS. Returns the
 * noise source, the part that ends last
 */
function click(ctx: AudioContext, out: AudioNode, at: number, level: number): AudioScheduledSourceNode {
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
  return noise
}

/** schedules the "tch-tch"; `ended` runs on the audio clock once its last part has played */
function schedule(ctx: AudioContext, ended: () => void): void {
  const at = ctx.currentTime + LEAD
  const out = ctx.createGain()
  // every part's level is relative to 1; this gain is the sound's volume
  out.gain.setValueAtTime(SHUTTER_VOLUME, at)
  out.connect(ctx.destination)
  click(ctx, out, at, 1)
  click(ctx, out, at + SHUTTER_GAP_SECONDS, CLOSE_LEVEL).onended = ended
}

/**
 * Returns the function that plays the shutter. The AudioContext is made on the first play, without a user gesture:
 * BCA's window allows that (autoplayPolicy in src/main/index.ts). Between captures the context is suspended (from the
 * last part's `onended`, so the audio clock drives it, no timer); a play resumes it first, waiting for a suspend still
 * in flight. Without Web Audio, or when it fails, nothing plays and nothing throws.
 */
export function createShutter(makeContext: () => AudioContext | null): () => void {
  let ctx: AudioContext | null = null
  /** sounds scheduled or waiting to be, not yet ended */
  let playing = 0
  let suspending: Promise<void> | null = null
  /** a sound's end, counted once */
  const ended = (audio: AudioContext): (() => void) => {
    let counted = false
    return () => {
      if (counted) return
      counted = true
      release(audio)
    }
  }
  const release = (audio: AudioContext): void => {
    playing = Math.max(0, playing - 1)
    if (playing > 0) return
    const done: Promise<void> = audio
      .suspend()
      .catch(() => undefined)
      .finally(() => {
        if (suspending === done) suspending = null
      })
    suspending = done
  }
  return () => {
    try {
      ctx ??= makeContext()
      if (!ctx) return
      const audio = ctx
      playing++
      if (suspending === null && audio.state === 'running') return schedule(audio, ended(audio))
      ;(suspending === null ? audio.resume() : suspending.then(() => audio.resume()))
        .then(() => schedule(audio, ended(audio)))
        .catch(() => void (playing = Math.max(0, playing - 1)))
    } catch {
      // a missing audio device must never break the window
      playing = Math.max(0, playing - 1)
    }
  }
}

/** this window's shutter */
export const playShutter = createShutter(() => (typeof AudioContext === 'undefined' ? null : new AudioContext()))
