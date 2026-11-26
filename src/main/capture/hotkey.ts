import { globalShortcut } from 'electron'
import { isValidAccelerator } from './cropMath'

export interface Hotkey {
  /** Registers `accelerator` in place of the current one; returns an error text when it cannot, null on success. */
  set(accelerator: string): string | null
  /** why the hotkey is not registered; null while it is */
  readonly error: string | null
  dispose(): void
}

/** One global hotkey that calls `onPress`. A failed registration leaves no hotkey active. */
export function createHotkey(onPress: () => void): Hotkey {
  let current: string | null = null
  let error: string | null = null
  const release = (): void => {
    if (current !== null) globalShortcut.unregister(current)
    current = null
  }
  return {
    get error() {
      return error
    },
    set(accelerator) {
      release()
      if (!isValidAccelerator(accelerator)) return (error = `HOTKEY INVALID: ${accelerator}`)
      let ok = false
      try {
        ok = globalShortcut.register(accelerator, onPress)
      } catch {
        ok = false
      }
      if (!ok) return (error = `HOTKEY ${accelerator} NOT REGISTERED (already in use?)`)
      current = accelerator
      return (error = null)
    },
    dispose: release
  }
}
