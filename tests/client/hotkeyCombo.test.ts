import { describe, expect, it } from 'vitest'
import { isValidAccelerator } from '@shared/accelerator'
import { comboOf } from '../../src/client/components/hotkeyCombo'

// Polish 3: the CAPTURE HOTKEY field records the next key combination as an Electron accelerator.

const press = (code: string, key: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean } = {}) => ({
  code,
  key,
  ctrlKey: mods.ctrl ?? false,
  altKey: mods.alt ?? false,
  shiftKey: mods.shift ?? false,
  metaKey: mods.meta ?? false
})

describe('comboOf', () => {
  it('Ctrl+Shift+C, modifiers in Electron order', () => {
    expect(comboOf(press('KeyC', 'C', { ctrl: true, shift: true }))).toEqual({ kind: 'key', accelerator: 'Ctrl+Shift+C' })
    expect(comboOf(press('KeyC', 'c', { shift: true, alt: true, ctrl: true, meta: true }))).toEqual({ kind: 'key', accelerator: 'Ctrl+Alt+Shift+Super+C' })
  })

  it('a modifier alone keeps waiting', () => {
    for (const [code, key] of [['ControlLeft', 'Control'], ['ShiftRight', 'Shift'], ['AltLeft', 'Alt'], ['MetaLeft', 'Meta'], ['AltRight', 'AltGraph']])
      expect(comboOf(press(code!, key!, { ctrl: true }))).toEqual({ kind: 'wait' })
  })

  it('Esc cancels; Backspace or Delete alone clears', () => {
    expect(comboOf(press('Escape', 'Escape'))).toEqual({ kind: 'cancel' })
    expect(comboOf(press('Backspace', 'Backspace'))).toEqual({ kind: 'clear' })
    expect(comboOf(press('Delete', 'Delete'))).toEqual({ kind: 'clear' })
    expect(comboOf(press('Delete', 'Delete', { ctrl: true, alt: true }))).toEqual({ kind: 'key', accelerator: 'Ctrl+Alt+Delete' })
  })

  it('a bare key is refused with the reason; an F-key alone is fine', () => {
    expect(comboOf(press('KeyC', 'c'))).toEqual({ kind: 'invalid', accelerator: 'C', reason: 'ADD CTRL, ALT OR SHIFT · ONLY AN F-KEY WORKS ALONE' })
    expect(comboOf(press('F8', 'F8'))).toEqual({ kind: 'key', accelerator: 'F8' })
    expect(comboOf(press('F24', 'F24'))).toEqual({ kind: 'key', accelerator: 'F24' })
  })

  it('maps letters, digits, F-keys, arrows, punctuation, the numpad and named keys by their physical code', () => {
    const ctrl = (code: string, key: string) => comboOf(press(code, key, { ctrl: true }))
    const cases: [string, string, string][] = [
      ['KeyZ', 'z', 'Ctrl+Z'],
      ['Digit5', '%', 'Ctrl+5'],
      ['F12', 'F12', 'Ctrl+F12'],
      ['ArrowUp', 'ArrowUp', 'Ctrl+Up'],
      ['ArrowLeft', 'ArrowLeft', 'Ctrl+Left'],
      ['Comma', ',', 'Ctrl+,'],
      ['Period', '.', 'Ctrl+.'],
      ['Slash', '/', 'Ctrl+/'],
      ['Semicolon', ';', 'Ctrl+;'],
      ['Quote', "'", "Ctrl+'"],
      ['BracketLeft', '[', 'Ctrl+['],
      ['BracketRight', ']', 'Ctrl+]'],
      ['Backslash', '\\', 'Ctrl+\\'],
      ['Minus', '-', 'Ctrl+-'],
      ['Equal', '=', 'Ctrl+='],
      ['Backquote', '`', 'Ctrl+`'],
      ['Numpad7', '7', 'Ctrl+num7'],
      ['NumpadAdd', '+', 'Ctrl+numadd'],
      ['NumpadEnter', 'Enter', 'Ctrl+Enter'],
      ['Space', ' ', 'Ctrl+Space'],
      ['PageDown', 'PageDown', 'Ctrl+PageDown'],
      ['Insert', 'Insert', 'Ctrl+Insert'],
      ['PrintScreen', 'PrintScreen', 'Ctrl+PrintScreen']
    ]
    for (const [code, key, accelerator] of cases) {
      expect(ctrl(code, key), code).toEqual({ kind: 'key', accelerator })
      expect(isValidAccelerator(accelerator), accelerator).toBe(true)
    }
    // a letter is the layout's letter (Windows virtual keys follow the layout): AZERTY's "a" sits on KeyQ
    expect(ctrl('KeyQ', 'a')).toEqual({ kind: 'key', accelerator: 'Ctrl+A' })
  })

  it('a key with no accelerator name is refused', () => {
    expect(comboOf(press('IntlBackslash', '<', { ctrl: true }))).toEqual({ kind: 'invalid', accelerator: '', reason: "THAT KEY CAN'T BE A HOTKEY" })
  })
})
