import { describe, expect, it } from 'vitest'
import { acceleratorToKeyCombo, comboState, createEdgeDetector, isComboDown, looseComboState, VK, type KeyCombo } from '../../src/main/capture/keyCombo'
import { isValidAccelerator } from '../../src/shared/accelerator'

const combo = (key: number, mods: Partial<KeyCombo> = {}): KeyCombo => ({ key, ctrl: false, shift: false, alt: false, win: false, ...mods })

describe('acceleratorToKeyCombo: modifiers', () => {
  it.each(['Ctrl', 'Control', 'CmdOrCtrl', 'CommandOrControl', 'ctrl', 'COMMANDORCONTROL'])('%s is Ctrl', (m) => {
    expect(acceleratorToKeyCombo(`${m}+F1`)).toEqual(combo(VK.F1, { ctrl: true }))
  })

  it('Shift is Shift', () => {
    expect(acceleratorToKeyCombo('Shift+F1')).toEqual(combo(VK.F1, { shift: true }))
  })

  it.each(['Alt', 'Option', 'alt'])('%s is Alt', (m) => {
    expect(acceleratorToKeyCombo(`${m}+F1`)).toEqual(combo(VK.F1, { alt: true }))
  })

  it.each(['Super', 'Meta', 'Cmd', 'Command'])('%s is the Windows key', (m) => {
    expect(acceleratorToKeyCombo(`${m}+F1`)).toEqual(combo(VK.F1, { win: true }))
  })

  it('AltGr is Ctrl + Alt (what Windows reports for the AltGr key)', () => {
    expect(acceleratorToKeyCombo('AltGr+F1')).toEqual(combo(VK.F1, { ctrl: true, alt: true }))
  })

  it('combines modifiers, and two names for the same modifier are still one', () => {
    expect(acceleratorToKeyCombo('Ctrl+Shift+C')).toEqual(combo(0x43, { ctrl: true, shift: true }))
    expect(acceleratorToKeyCombo('Ctrl+Alt+Shift+Super+F9')).toEqual(combo(VK.F1 + 8, { ctrl: true, shift: true, alt: true, win: true }))
    expect(acceleratorToKeyCombo('Ctrl+CmdOrCtrl+F2')).toEqual(combo(VK.F1 + 1, { ctrl: true }))
    expect(acceleratorToKeyCombo('AltGr+Alt+F2')).toEqual(combo(VK.F1 + 1, { ctrl: true, alt: true }))
  })
})

describe('acceleratorToKeyCombo: keys', () => {
  it('letters, either case, are their capital letter virtual key', () => {
    for (let i = 0; i < 26; i++) {
      const upper = String.fromCharCode(65 + i)
      expect(acceleratorToKeyCombo(`Ctrl+${upper}`)?.key).toBe(0x41 + i)
      expect(acceleratorToKeyCombo(`Ctrl+${upper.toLowerCase()}`)?.key).toBe(0x41 + i)
    }
  })

  it('digits are the top-row digit keys', () => {
    for (let d = 0; d <= 9; d++) expect(acceleratorToKeyCombo(`Ctrl+${d}`)?.key).toBe(0x30 + d)
  })

  it('F1 to F24, alone or with modifiers', () => {
    for (let n = 1; n <= 24; n++) {
      expect(acceleratorToKeyCombo(`F${n}`)).toEqual(combo(0x70 + n - 1))
      expect(acceleratorToKeyCombo(`Shift+f${n}`)?.key).toBe(0x70 + n - 1)
    }
  })

  it('the numpad keys', () => {
    for (let d = 0; d <= 9; d++) expect(acceleratorToKeyCombo(`Ctrl+num${d}`)?.key).toBe(0x60 + d)
    expect(acceleratorToKeyCombo('Ctrl+nummult')?.key).toBe(0x6a)
    expect(acceleratorToKeyCombo('Ctrl+numadd')?.key).toBe(0x6b)
    expect(acceleratorToKeyCombo('Ctrl+numsub')?.key).toBe(0x6d)
    expect(acceleratorToKeyCombo('Ctrl+numdec')?.key).toBe(0x6e)
    expect(acceleratorToKeyCombo('Ctrl+numdiv')?.key).toBe(0x6f)
  })

  it.each([
    ['Space', 0x20], ['Tab', 0x09], ['Capslock', 0x14], ['Numlock', 0x90], ['Scrolllock', 0x91], ['Backspace', 0x08],
    ['Delete', 0x2e], ['Insert', 0x2d], ['Return', 0x0d], ['Enter', 0x0d], ['Up', 0x26], ['Down', 0x28], ['Left', 0x25],
    ['Right', 0x27], ['Home', 0x24], ['End', 0x23], ['PageUp', 0x21], ['PageDown', 0x22], ['Escape', 0x1b], ['Esc', 0x1b],
    ['PrintScreen', 0x2c], ['Pause', 0x13]
  ])('the named key %s', (name, vk) => {
    expect(acceleratorToKeyCombo(`Ctrl+${name}`)).toEqual(combo(vk, { ctrl: true }))
  })

  it.each([
    ['`', 0xc0], ['-', 0xbd], ['=', 0xbb], ['[', 0xdb], [']', 0xdd], ['\\', 0xdc], [';', 0xba], ["'", 0xde], [',', 0xbc],
    ['.', 0xbe], ['/', 0xbf]
  ])('the US-layout punctuation key %s', (key, vk) => {
    expect(acceleratorToKeyCombo(`Ctrl+${key}`)).toEqual(combo(vk, { ctrl: true }))
  })

  it('Plus is Shift and the = key, as Electron reads it', () => {
    expect(acceleratorToKeyCombo('Ctrl+Plus')).toEqual(combo(0xbb, { ctrl: true, shift: true }))
    expect(acceleratorToKeyCombo('Shift+Plus')).toEqual(combo(0xbb, { shift: true }))
  })

  it('maps every key the accelerator rule accepts', () => {
    const keys = [
      ...'abcdefghijklmnopqrstuvwxyz0123456789',
      ...Array.from({ length: 24 }, (_, i) => `f${i + 1}`),
      ...Array.from({ length: 10 }, (_, i) => `num${i}`),
      'numdec', 'numadd', 'numsub', 'nummult', 'numdiv',
      ...'`-=[]\\;\',./',
      'space', 'tab', 'capslock', 'numlock', 'scrolllock', 'backspace', 'delete', 'insert', 'return', 'enter', 'up', 'down',
      'left', 'right', 'home', 'end', 'pageup', 'pagedown', 'escape', 'esc', 'plus', 'printscreen', 'pause'
    ]
    for (const key of keys) {
      expect(isValidAccelerator(`Ctrl+${key}`), key).toBe(true)
      expect(acceleratorToKeyCombo(`Ctrl+${key}`), key).not.toBeNull()
    }
  })
})

describe('acceleratorToKeyCombo: what it cannot map', () => {
  it.each(['', 'C', 'Ctrl+', 'Ctrl+Shift', 'Hyper+C', 'Ctrl+Ctrl+C', 'Ctrl+F25', 'Ctrl+MediaPlayPause', 'Ctrl+!', ' Ctrl+C', 'Ctrl+C+D'])(
    '%j is null',
    (value) => {
      expect(acceleratorToKeyCombo(value)).toBeNull()
    }
  )

  it('non-strings are null', () => {
    expect(acceleratorToKeyCombo(undefined as unknown as string)).toBeNull()
    expect(acceleratorToKeyCombo(42 as unknown as string)).toBeNull()
  })
})

/** A fake key-state reader over the set of virtual keys held down; it records every key it was asked about. */
function keyboard(...down: number[]) {
  const held = new Set(down)
  const asked: number[] = []
  return {
    asked,
    isDown: (vk: number) => {
      asked.push(vk)
      return held.has(vk)
    }
  }
}

describe('isComboDown: exactly the combo modifiers', () => {
  const ctrlShiftC = combo(0x43, { ctrl: true, shift: true })

  it('is down when the key and exactly its modifiers are down', () => {
    expect(isComboDown(ctrlShiftC, keyboard(0x43, VK.CONTROL, VK.SHIFT).isDown)).toBe(true)
  })

  it('is not down while a required modifier is up', () => {
    expect(isComboDown(ctrlShiftC, keyboard(0x43, VK.CONTROL).isDown)).toBe(false)
    expect(isComboDown(ctrlShiftC, keyboard(0x43).isDown)).toBe(false)
  })

  it('is not down while an extra modifier is held: Ctrl+Shift+Alt+C is not Ctrl+Shift+C', () => {
    expect(isComboDown(ctrlShiftC, keyboard(0x43, VK.CONTROL, VK.SHIFT, VK.MENU).isDown)).toBe(false)
    expect(isComboDown(ctrlShiftC, keyboard(0x43, VK.CONTROL, VK.SHIFT, VK.LWIN).isDown)).toBe(false)
    expect(isComboDown(ctrlShiftC, keyboard(0x43, VK.CONTROL, VK.SHIFT, VK.RWIN).isDown)).toBe(false)
  })

  it('an F-key alone fires only with no modifier held', () => {
    const f9 = combo(VK.F1 + 8)
    expect(isComboDown(f9, keyboard(VK.F1 + 8).isDown)).toBe(true)
    expect(isComboDown(f9, keyboard(VK.F1 + 8, VK.SHIFT).isDown)).toBe(false)
  })

  it('the Windows key is down when either the left or the right one is', () => {
    const superF1 = combo(VK.F1, { win: true })
    expect(isComboDown(superF1, keyboard(VK.F1, VK.LWIN).isDown)).toBe(true)
    expect(isComboDown(superF1, keyboard(VK.F1, VK.RWIN).isDown)).toBe(true)
    expect(isComboDown(superF1, keyboard(VK.F1).isDown)).toBe(false)
  })

  it('reads only the key while it is up (the cheap path of every poll)', () => {
    const kb = keyboard(VK.CONTROL, VK.SHIFT)
    expect(isComboDown(ctrlShiftC, kb.isDown)).toBe(false)
    expect(kb.asked).toEqual([0x43])
  })
})

describe('comboState', () => {
  const ctrlShiftC = combo(0x43, { ctrl: true, shift: true })
  it('is up with the key up, down with exactly the combo, and key with the key held but other modifiers', () => {
    expect(comboState(ctrlShiftC, keyboard(VK.CONTROL, VK.SHIFT).isDown)).toBe('up')
    expect(comboState(ctrlShiftC, keyboard(0x43, VK.CONTROL, VK.SHIFT).isDown)).toBe('down')
    expect(comboState(ctrlShiftC, keyboard(0x43, VK.CONTROL).isDown)).toBe('key')
  })
})

describe('looseComboState: an overlay key fires with modifiers held, unless that is another BCA hotkey', () => {
  const VK_F8 = VK.F1 + 7
  const VK_F9 = VK.F1 + 8
  const keys = (...down: number[]) => keyboard(...down).isDown
  const F8 = acceleratorToKeyCombo('F8')!
  const CAP = acceleratorToKeyCombo('Ctrl+Shift+F9')!
  const F9 = acceleratorToKeyCombo('F9')!

  it('a bare key is down alone or with any modifier held', () => {
    expect(looseComboState(F8, keys(VK_F8), [CAP])).toBe('down')
    // sprinting
    expect(looseComboState(F8, keys(VK_F8, VK.SHIFT), [CAP])).toBe('down')
    expect(looseComboState(F9, keys(VK_F9, VK.CONTROL), [CAP])).toBe('down')
    expect(looseComboState(F8, keys(VK_F8, VK.CONTROL, VK.SHIFT, VK.MENU, VK.LWIN), [])).toBe('down')
  })

  it('is key, not down, while the full combination pressed is a reserved one', () => {
    // that is the capture hotkey
    expect(looseComboState(F9, keys(VK_F9, VK.CONTROL, VK.SHIFT), [CAP])).toBe('key')
    // a bare key that is exactly a reserved combination never fires
    expect(looseComboState(F9, keys(VK_F9), [F9])).toBe('key')
  })

  it('a reserved combination on another key does not block it', () => {
    const capC = acceleratorToKeyCombo('Ctrl+Shift+C')!
    expect(looseComboState(F9, keys(VK_F9, 0x43, VK.CONTROL, VK.SHIFT), [capC])).toBe('down')
  })

  it('a combo with modifiers stays exact', () => {
    expect(looseComboState(CAP, keys(VK_F9, VK.CONTROL), [])).toBe('key')
    expect(looseComboState(CAP, keys(VK_F9, VK.CONTROL, VK.SHIFT), [])).toBe('down')
    expect(looseComboState(CAP, keys(VK_F9, VK.CONTROL, VK.SHIFT, VK.MENU), [])).toBe('key')
  })

  it('is up with the key up, reading only the key', () => {
    expect(looseComboState(F8, keys(), [])).toBe('up')
    const kb = keyboard(VK.CONTROL, VK.SHIFT)
    expect(looseComboState(F8, kb.isDown, [CAP])).toBe('up')
    expect(kb.asked).toEqual([VK_F8])
  })
})

describe('createEdgeDetector', () => {
  it('fires once on the press and not again until the key is released', () => {
    const edge = createEdgeDetector()
    expect((['up', 'down', 'down', 'down', 'up', 'up', 'down', 'up'] as const).map((s) => edge(s))).toEqual([false, true, false, false, false, false, true, false])
  })

  it('a modifier released and pressed again while the key is held does not fire again', () => {
    const edge = createEdgeDetector()
    expect((['up', 'down', 'key', 'down', 'key', 'down', 'up', 'down'] as const).map((s) => edge(s))).toEqual([false, true, false, false, false, false, false, true])
  })

  it('does not fire for a combo already held when it starts: it waits for a release first', () => {
    const edge = createEdgeDetector()
    expect((['down', 'down', 'up', 'down'] as const).map((s) => edge(s))).toEqual([false, false, false, true])
    // nor for the key held with other modifiers then turning into the combo
    const held = createEdgeDetector()
    expect((['key', 'down', 'up', 'down'] as const).map((s) => held(s))).toEqual([false, false, false, true])
  })

  it('every detector keeps its own state', () => {
    const a = createEdgeDetector()
    const b = createEdgeDetector()
    expect(a('up')).toBe(false)
    expect(a('down')).toBe(true)
    expect(b('down')).toBe(false)
  })
})
