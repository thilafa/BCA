// The CAPTURE HOTKEY recorder's key reading: one keydown to an Electron accelerator (Windows: Ctrl, not
// CommandOrControl), held to the shared rule that only an F-key goes without a modifier.
import { F_KEY, isValidAccelerator } from '@shared/accelerator'

/** What a recorder reads off a keydown. */
export interface KeyPress {
  code: string
  key: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

export type Combo =
  /** a modifier alone: keep listening */
  | { kind: 'wait' }
  /** Esc: stop, the previous value back */
  | { kind: 'cancel' }
  /** Backspace or Delete alone: empty the field */
  | { kind: 'clear' }
  | { kind: 'key'; accelerator: string }
  /** not a hotkey; `accelerator` is what was pressed ('' when the key has no accelerator name) */
  | { kind: 'invalid'; accelerator: string; reason: string }

export const NEEDS_MODIFIER = 'ADD CTRL, ALT OR SHIFT · ONLY AN F-KEY WORKS ALONE'
export const NOT_A_HOTKEY = "THAT KEY CAN'T BE A HOTKEY"

const MODIFIER_CODE = /^(?:Shift|Control|Alt|Meta|OS)(?:Left|Right)$/
const MODIFIER_KEY = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS'])

/** keys named by their physical code (US positions, as Electron names them) */
const BY_CODE: Record<string, string> = {
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`',
  NumpadDecimal: 'numdec', NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv',
  NumpadEnter: 'Enter', Enter: 'Enter', Space: 'Space', Tab: 'Tab', Insert: 'Insert', Delete: 'Delete', Backspace: 'Backspace',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', PrintScreen: 'PrintScreen', Pause: 'Pause',
  ScrollLock: 'Scrolllock', CapsLock: 'Capslock', NumLock: 'Numlock'
}

/** The accelerator name of the key pressed, or null when it has none. */
function keyName(e: KeyPress): string | null {
  // a letter is the layout's letter: Windows virtual keys follow the layout
  if (/^[a-z]$/i.test(e.key)) return e.key.toUpperCase()
  const letter = /^Key([A-Z])$/.exec(e.code)
  if (letter) return letter[1]!
  const digit = /^Digit(\d)$/.exec(e.code)
  if (digit) return digit[1]!
  if (F_KEY.test(e.code)) return e.code
  const pad = /^Numpad(\d)$/.exec(e.code)
  if (pad) return `num${pad[1]}`
  return BY_CODE[e.code] ?? null
}

/** One keydown, read as a hotkey: Ctrl+Alt+Shift+Super in that order, then the key. */
export function comboOf(e: KeyPress): Combo {
  if (MODIFIER_CODE.test(e.code) || MODIFIER_KEY.has(e.key)) return { kind: 'wait' }
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter((m): m is string => m !== false)
  if (e.code === 'Escape' || e.key === 'Escape') return { kind: 'cancel' }
  if (mods.length === 0 && (e.code === 'Backspace' || e.code === 'Delete')) return { kind: 'clear' }
  const key = keyName(e)
  if (key === null) return { kind: 'invalid', accelerator: '', reason: NOT_A_HOTKEY }
  const accelerator = [...mods, key].join('+')
  if (isValidAccelerator(accelerator)) return { kind: 'key', accelerator }
  return { kind: 'invalid', accelerator, reason: mods.length === 0 ? NEEDS_MODIFIER : NOT_A_HOTKEY }
}
