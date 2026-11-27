// The capture hotkey's rule, shared by the PC (settings, globalShortcut) and the client's key recorder.

const MODIFIERS = new Set(['command', 'cmd', 'control', 'ctrl', 'commandorcontrol', 'cmdorctrl', 'alt', 'option', 'altgr', 'shift', 'super', 'meta'])
const NAMED_KEYS = new Set([
  'space', 'tab', 'capslock', 'numlock', 'scrolllock', 'backspace', 'delete', 'insert', 'return', 'enter',
  'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown', 'escape', 'esc', 'plus',
  'printscreen', 'pause'
])
const KEY = /^(?:[a-z0-9]|f(?:[1-9]|1\d|2[0-4])|num(?:[0-9]|dec|add|sub|mult|div)|[`\-=[\]\\;',./])$/

export const F_KEY = /^f(?:[1-9]|1\d|2[0-4])$/i

/**
 * Electron accelerator syntax: unique modifiers and exactly one trailing key, joined by '+'. A global shortcut
 * takes its key from every app, the game included, so only an F-key may go without a modifier.
 */
export function isValidAccelerator(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) return false
  const parts = value.split('+')
  const key = parts.pop()!.toLowerCase()
  if (!(KEY.test(key) || NAMED_KEYS.has(key))) return false
  if (parts.length === 0 && !F_KEY.test(key)) return false
  const seen = new Set<string>()
  for (const part of parts) {
    const m = part.toLowerCase()
    if (!MODIFIERS.has(m) || seen.has(m)) return false
    seen.add(m)
  }
  return true
}
