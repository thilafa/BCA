const DEVICE_KEY = 'bca.device.v1'
/** as the PC checks it (src/main/deviceStore.ts isDeviceId) */
const VALID = /^[A-Za-z0-9_-]{8,64}$/

/** a fresh random id: a UUID where the browser has one (it needs a secure page), else 128 random bits in hex */
function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * This screen's device id, kept in its own browser storage: the PC remembers a paired device by it (Connections'
 * "paired · not connected now"). Storage refused (a private window, blocked site data): a new id each time, so the
 * PC sees a new device each time, and the app goes on.
 */
export function deviceId(): string {
  try {
    const stored = globalThis.localStorage?.getItem(DEVICE_KEY)
    if (stored && VALID.test(stored)) return stored
  } catch {
    // storage refused: a new id
  }
  const id = newId()
  try {
    globalThis.localStorage?.setItem(DEVICE_KEY, id)
  } catch {
    // storage refused: this page keeps it only
  }
  return id
}
