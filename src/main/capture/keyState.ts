// Reads the physical key state on Windows: user32 GetAsyncKeyState through koffi (an FFI library with prebuilt
// binaries; its native module ships unpacked next to app.asar, see electron-builder.yml). Read-only: it never sends
// input anywhere. The packaged-app check (scripts/check-packaged-deps.mjs) runs this loader inside BCA.exe.
import type { IsKeyDown } from './keyCombo'

/** GetAsyncKeyState's high bit: the key is down now (the low bit, "pressed since the last call", is not used). */
const DOWN = 0x8000

/** Loads the key-state reader; throws when the platform is not Windows or koffi/user32 cannot be loaded. */
export function loadWin32KeyState(platform: string = process.platform): IsKeyDown {
  if (platform !== 'win32') throw new Error(`no key-state reader on ${platform}`)
  // required here, not imported at the top: a koffi that fails to load must leave BCA running on the fallback
  const koffi = require('koffi') as typeof import('koffi')
  const user32 = koffi.load('user32.dll')
  const getAsyncKeyState = user32.func('short __stdcall GetAsyncKeyState(int vKey)') as (vKey: number) => number
  return (vk) => (getAsyncKeyState(vk) & DOWN) !== 0
}
