// The capture hotkey as physical keys: an Electron accelerator (src/shared/accelerator.ts) mapped to Windows
// virtual-key codes, so the key-state poller (keyStateHotkey.ts) can watch the keyboard with GetAsyncKeyState.
// Pure: no Electron, no Win32.
import { isValidAccelerator } from '../../shared/accelerator'

/** The Windows virtual-key codes named here (winuser.h). */
export const VK = Object.freeze({
  SHIFT: 0x10,
  CONTROL: 0x11,
  /** Alt */
  MENU: 0x12,
  LWIN: 0x5b,
  RWIN: 0x5c,
  F1: 0x70,
  /** the US layout's = and + key */
  OEM_PLUS: 0xbb
})

/** A hotkey as physical keys: one virtual key plus the modifiers that must be held with it. */
export interface KeyCombo {
  key: number
  ctrl: boolean
  shift: boolean
  alt: boolean
  /** either Windows key */
  win: boolean
}

type Modifier = 'ctrl' | 'shift' | 'alt' | 'win'

const MODIFIERS: Record<string, readonly Modifier[]> = {
  ctrl: ['ctrl'],
  control: ['ctrl'],
  cmdorctrl: ['ctrl'],
  commandorcontrol: ['ctrl'],
  shift: ['shift'],
  alt: ['alt'],
  option: ['alt'],
  // the AltGr key reaches Windows as Ctrl + Alt
  altgr: ['ctrl', 'alt'],
  super: ['win'],
  meta: ['win'],
  cmd: ['win'],
  command: ['win']
}

const NAMED: Record<string, number> = {
  space: 0x20,
  tab: 0x09,
  capslock: 0x14,
  numlock: 0x90,
  scrolllock: 0x91,
  backspace: 0x08,
  delete: 0x2e,
  insert: 0x2d,
  return: 0x0d,
  enter: 0x0d,
  up: 0x26,
  down: 0x28,
  left: 0x25,
  right: 0x27,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pagedown: 0x22,
  escape: 0x1b,
  esc: 0x1b,
  // Windows reports Print Screen to GetAsyncKeyState unreliably (often only on release); an F-key is the safer choice
  printscreen: 0x2c,
  pause: 0x13,
  // Electron's "Plus" is the + character: Shift and the = key on the US layout (acceleratorToKeyCombo adds the Shift)
  plus: VK.OEM_PLUS,
  // the numpad keys are their own virtual keys while Num Lock is on
  nummult: 0x6a,
  numadd: 0x6b,
  numsub: 0x6d,
  numdec: 0x6e,
  numdiv: 0x6f,
  // US-layout punctuation (VK_OEM_*): Electron names these keys by the US character they carry
  '`': 0xc0,
  '-': 0xbd,
  '=': VK.OEM_PLUS,
  '[': 0xdb,
  ']': 0xdd,
  '\\': 0xdc,
  ';': 0xba,
  "'": 0xde,
  ',': 0xbc,
  '.': 0xbe,
  '/': 0xbf
}

function keyCode(key: string): number | null {
  if (/^[a-z]$/.test(key)) return key.toUpperCase().charCodeAt(0)
  if (/^[0-9]$/.test(key)) return key.charCodeAt(0)
  const f = /^f([1-9]|1\d|2[0-4])$/.exec(key)
  if (f) return VK.F1 + Number(f[1]) - 1
  const pad = /^num([0-9])$/.exec(key)
  if (pad) return 0x60 + Number(pad[1])
  return NAMED[key] ?? null
}

/**
 * The physical keys of an Electron accelerator, or null for anything isValidAccelerator rejects or this cannot map.
 * "Plus" is Shift and the = key, as Electron reads it (its "+" character needs Shift on the US layout).
 */
export function acceleratorToKeyCombo(accelerator: string): KeyCombo | null {
  if (!isValidAccelerator(accelerator)) return null
  const parts = accelerator.toLowerCase().split('+')
  const keyName = parts.pop()!
  const key = keyCode(keyName)
  if (key === null) return null
  const combo: KeyCombo = { key, ctrl: false, shift: keyName === 'plus', alt: false, win: false }
  for (const part of parts) {
    const mods = MODIFIERS[part]
    if (!mods) return null
    for (const m of mods) combo[m] = true
  }
  return combo
}

/** Whether a virtual key is held down right now. */
export type IsKeyDown = (vk: number) => boolean

/**
 * Whether the combo is held: its key and exactly its modifiers. An extra modifier blocks it, so Ctrl+Shift+Alt+C
 * does not fire Ctrl+Shift+C, and an F-key alone does not fire while Shift is held. The key is read first and the
 * modifiers only while it is down, so a poll with the key up costs one read.
 */
export function isComboDown(combo: KeyCombo, isDown: IsKeyDown): boolean {
  return comboState(combo, isDown) === 'down'
}

/** A poll of the combo: its key up, the key held without exactly its modifiers, or the combo down. */
export type ComboState = 'up' | 'key' | 'down'

/** The combo's state (see isComboDown); the key is read first, the modifiers only while it is down. */
export function comboState(combo: KeyCombo, isDown: IsKeyDown): ComboState {
  if (!isDown(combo.key)) return 'up'
  const exact =
    isDown(VK.CONTROL) === combo.ctrl && isDown(VK.SHIFT) === combo.shift && isDown(VK.MENU) === combo.alt && (isDown(VK.LWIN) || isDown(VK.RWIN)) === combo.win
  return exact ? 'down' : 'key'
}

/**
 * Like comboState, but a combo without modifiers is also `down` while modifiers are held — unless a `reserved` combo
 * is down. The overlay's keys use it: the game receives them too, and the owner may be holding Shift (sprint) or Ctrl
 * (crouch) when pressing one. A reserved combo is another BCA hotkey: only one on the same key can be what was
 * pressed, so Ctrl+Shift+F9 (capture) does not also fire a bare F9, and a bare key that is exactly a reserved one
 * never fires. A combo with modifiers stays exact. The key is read first, the rest only while it is down.
 */
export function looseComboState(combo: KeyCombo, isDown: IsKeyDown, reserved: readonly KeyCombo[]): ComboState {
  if (combo.ctrl || combo.shift || combo.alt || combo.win) return comboState(combo, isDown)
  if (!isDown(combo.key)) return 'up'
  return reserved.some((r) => r.key === combo.key && comboState(r, isDown) === 'down') ? 'key' : 'down'
}

/**
 * A rising-edge detector over polls of the combo: true once on the press, then false until the combo's key has been
 * released — a modifier let go and pressed again while the key is held does not fire a second time. It starts as if
 * the combo were held, so a combo already down when watching starts (the keys just recorded as the new hotkey, say)
 * does not fire until its key is released and pressed again.
 */
export function createEdgeDetector(): (state: ComboState) => boolean {
  let armed = false
  return (state) => {
    if (state === 'up') {
      armed = true
      return false
    }
    if (state !== 'down' || !armed) return false
    armed = false
    return true
  }
}
