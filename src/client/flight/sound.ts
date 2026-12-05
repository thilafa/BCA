import type { FlightSound } from '@shared/protocol'

/** Plays the FLIGHT sounds (spec §9). Silent, never throwing, where Web Audio is missing or refused. */
export interface FlightSoundPlayer {
  play(sound: FlightSound): void
}

/** the key press sample: Kenney UI Audio `click1` (CC0), served from src/client/public */
const PRESS_SAMPLE_URL = '/sounds/click1.wav'
/** the prototype's volumes: a press at 0.8; the synths at its `min(0.5, vol × 0.5)` of 0.35 (ok), 0.7 (req), 1 (warn) */
const PRESS_GAIN = 0.8
const SYNTH_GAIN: Record<Exclude<FlightSound, 'press'>, number> = { confirm: 0.175, request: 0.35, warning: 0.5 }

/** The prototype's `tone`: an oscillator swept f0 → f1 through a low-pass, with a short attack and an exponential fade. */
function tone(a: AudioContext, f0: number, f1: number, t0: number, dur: number, vol: number, type: OscillatorType): void {
  const o = a.createOscillator()
  const g = a.createGain()
  const lp = a.createBiquadFilter()
  o.type = type
  o.frequency.setValueAtTime(f0, t0)
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur)
  lp.type = 'lowpass'
  lp.frequency.value = 2200
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
  o.connect(lp)
  lp.connect(g)
  g.connect(a.destination)
  o.start(t0)
  o.stop(t0 + dur + 0.02)
}

/** The prototype's `burst`: a decaying noise click through a low-pass. */
function burst(a: AudioContext, t0: number, dur: number, cutoff: number, vol: number): void {
  const n = Math.round(a.sampleRate * dur)
  const b = a.createBuffer(1, n, a.sampleRate)
  const d = b.getChannelData(0)
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3)
  const s = a.createBufferSource()
  const lp = a.createBiquadFilter()
  const g = a.createGain()
  s.buffer = b
  lp.type = 'lowpass'
  lp.frequency.value = cutoff
  g.gain.value = vol
  s.connect(lp)
  lp.connect(g)
  g.connect(a.destination)
  s.start(t0)
}

/** The prototype's `SYN.relay`, `SYN.soft` and `SYN.chime`. */
const SYNTH: Record<Exclude<FlightSound, 'press'>, (a: AudioContext, t: number, v: number) => void> = {
  confirm: (a, t, v) => {
    burst(a, t, 0.012, 2600, v * 1.2)
    burst(a, t + 0.035, 0.02, 1100, v * 1.4)
    tone(a, 120, 70, t + 0.035, 0.05, v * 0.7, 'sine')
  },
  request: (a, t, v) => {
    tone(a, 330, 260, t, 0.09, v * 0.8, 'sine')
    burst(a, t, 0.015, 900, v)
  },
  warning: (a, t, v) => {
    tone(a, 660, 655, t, 0.5, v, 'sine')
    tone(a, 440, 437, t + 0.16, 0.7, v, 'sine')
  }
}

const defaultContext = (): AudioContext | null => {
  const w = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }
  const C = w.AudioContext ?? w.webkitAudioContext
  return C ? new C() : null
}

/**
 * A FLIGHT sound player. The context is made on the first `unlock` or `play` (and the press sample fetched then);
 * Chromium may start it suspended until a user gesture, so `unlock` resumes it and a suspended context plays nothing.
 */
export function createFlightSound(audioContextFactory?: () => AudioContext): FlightSoundPlayer & { unlock(): void } {
  let ctx: AudioContext | null = null
  let unavailable = false
  let sample: AudioBuffer | null = null

  const audio = (): AudioContext | null => {
    if (unavailable) return null
    if (!ctx) {
      try {
        ctx = audioContextFactory ? audioContextFactory() : defaultContext()
      } catch {
        ctx = null
      }
      if (!ctx) {
        unavailable = true
        return null
      }
      const a = ctx
      void (async () => {
        try {
          const res = await fetch(PRESS_SAMPLE_URL)
          sample = await a.decodeAudioData(await res.arrayBuffer())
        } catch {
          // no sample: presses stay silent
        }
      })()
    }
    if (ctx.state !== 'running') {
      try {
        void ctx.resume().catch(() => undefined)
      } catch {
        // resume refused: stays silent
      }
    }
    return ctx
  }

  return {
    unlock: () => void audio(),
    play(sound) {
      const a = audio()
      if (!a || a.state !== 'running') return
      try {
        if (sound === 'press') {
          if (!sample) return
          const s = a.createBufferSource()
          const g = a.createGain()
          s.buffer = sample
          g.gain.value = PRESS_GAIN
          s.connect(g)
          g.connect(a.destination)
          s.start()
        } else {
          SYNTH[sound](a, a.currentTime + 0.005, SYNTH_GAIN[sound])
        }
      } catch {
        // a node refused: silent
      }
    }
  }
}

let shared: (FlightSoundPlayer & { unlock(): void }) | null = null

/**
 * This page's player, made on first use. It resumes its context on the first pointer or key event after that, as the
 * prototype does, in case the browser started it suspended.
 */
export function flightSound(): FlightSoundPlayer {
  if (!shared) {
    const player = createFlightSound()
    shared = player
    if (typeof document !== 'undefined') {
      for (const e of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(e, player.unlock, true)
    }
    player.unlock()
  }
  return shared
}

/** LOCAL SOUND: this tablet plays its own presses (main sends sounds to the PC only); remembered by this browser */
export const LOCAL_SOUND_KEY = 'bca.flightLocalSound'

/** the last choice on this page, for when storage is refused */
let localSoundHere = false

export function readLocalSound(): boolean {
  try {
    return localStorage.getItem(LOCAL_SOUND_KEY) === 'on'
  } catch {
    return localSoundHere // storage refused: off until switched on here
  }
}

export function writeLocalSound(on: boolean): void {
  localSoundHere = on
  try {
    localStorage.setItem(LOCAL_SOUND_KEY, on ? 'on' : 'off')
  } catch {
    // storage refused: the choice lasts for this page only
  }
}
