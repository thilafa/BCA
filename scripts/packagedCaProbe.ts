// Built by scripts/check-packaged-deps.mjs the way electron-vite builds the main process (CommonJS, every package
// external) and run inside the packaged app, so the LAN certificate authority is created by the app's own code
// (src/main/tls.ts, with its Reflect metadata shim) from the packages in app.asar, and the capture hotkey's key-state
// reader (src/main/capture/keyState.ts) loads koffi and user32 GetAsyncKeyState the way the app does.
import { VK } from '../src/main/capture/keyCombo'
import { loadWin32GameWindow } from '../src/main/capture/gameWindow'
import { loadWin32KeyState } from '../src/main/capture/keyState'
import { certLibs, createCa } from '../src/main/tls'

export { installReflectMetadata } from '../src/main/reflectMetadata'

const NAME_CONSTRAINTS_OID = '2.5.29.30'

/** Creates a CA exactly as LAN HTTPS does and checks it is a CA with critical name constraints; returns its subject. */
export async function checkCa(): Promise<string> {
  const ca = await createCa()
  const { x509 } = await certLibs()
  const cert = new x509.X509Certificate(ca.certPem)
  if (cert.getExtension(x509.BasicConstraintsExtension)?.ca !== true) throw new Error('the certificate is not a CA')
  if (cert.getExtension(NAME_CONSTRAINTS_OID)?.critical !== true) throw new Error('the CA has no critical name constraints')
  if (!(await cert.verify({ signatureOnly: true }))) throw new Error('the CA signature does not verify')
  return cert.subject
}

/**
 * Loads the capture hotkey's key-state reader (koffi, user32 GetAsyncKeyState) and reads one key, without sending
 * any input; returns where koffi's native module was loaded from.
 */
export function checkKeyState(): string {
  const isDown = loadWin32KeyState()
  const state = isDown(VK.F1 + 23)
  if (typeof state !== 'boolean') throw new Error(`GetAsyncKeyState gave ${typeof state}, not a key state`)
  const native = Object.keys(require.cache).find((f) => f.endsWith('koffi.node'))
  return native ?? 'koffi.node (not in require.cache)'
}

/**
 * Loads the capture's game-window lookup (koffi, user32 EnumWindows, dwmapi DwmGetWindowAttribute / GetWindowRect) and asks once where a window
 * titled "Star Citizen" is; read-only. Returns what it found, as a shape only (no title, no handle).
 */
export function checkGameWindow(): string {
  const rect = loadWin32GameWindow()()
  if (rect !== null && !(rect.width > 0 && rect.height > 0)) throw new Error('the window lookup gave an empty rect')
  return rect === null ? 'no game window open' : 'a game window is open'
}
