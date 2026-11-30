import { describe, expect, it } from 'vitest'
import { VK } from '../../src/main/capture/keyCombo'
import { loadWin32KeyState } from '../../src/main/capture/keyState'

describe('loadWin32KeyState', () => {
  it('has no reader off Windows', () => {
    expect(() => loadWin32KeyState('linux')).toThrow('no key-state reader on linux')
    expect(() => loadWin32KeyState('darwin')).toThrow('no key-state reader on darwin')
  })

  // reads (never sends) the state of one key through koffi and user32
  it.runIf(process.platform === 'win32')('reads a key state through koffi on Windows', () => {
    const isDown = loadWin32KeyState()
    expect(typeof isDown(VK.F1 + 23)).toBe('boolean')
  })
})
