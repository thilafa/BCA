// Each screen keeps a stable random device id in its own browser storage, sent with screen.view so the PC remembers a
// paired device while it is away (Connections). Storage refused: a new id for this page, never a crash.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deviceId } from '../../src/client/nav/deviceId'

const KEY = 'bca.device.v1'
const VALID = /^[A-Za-z0-9_-]{8,64}$/

afterEach(() => {
  localStorage.removeItem(KEY)
  vi.restoreAllMocks()
})

describe('deviceId', () => {
  it('makes a valid id once and keeps it in this screen\'s storage', () => {
    const first = deviceId()
    expect(first).toMatch(VALID)
    expect(localStorage.getItem(KEY)).toBe(first)
    expect(deviceId()).toBe(first)
  })

  it('replaces a stored value that is not an id', () => {
    localStorage.setItem(KEY, 'not an id!')
    const id = deviceId()
    expect(id).toMatch(VALID)
    expect(localStorage.getItem(KEY)).toBe(id)
  })

  it('without storage, a new id each time (a new device), never a throw', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const a = deviceId()
    const b = deviceId()
    expect(a).toMatch(VALID)
    expect(b).toMatch(VALID)
    expect(a).not.toBe(b)
  })
})
