import * as crypto from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { codesEqual, createPairingGuard, GLOBAL_COOLDOWN_MS, GLOBAL_WRONG_MAX, PER_ADDRESS_WRONG_MAX } from '../../src/main/pairing'
import { pairingPage, PAIRING_PAGE_CSP, TOO_MANY_TRIES, WRONG_CODE } from '../../src/main/pairingPage'
import { generateCode, isValidCode } from '../../src/main/settings'

vi.mock('node:crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:crypto')>()
  return { ...real, timingSafeEqual: vi.fn(real.timingSafeEqual) }
})

const CODE = '482913'
const A = '192.168.1.30'
const B = '192.168.1.31'

function guardAt(start = 1_000_000) {
  let t = start
  const onLockout = vi.fn()
  const guard = createPairingGuard({ onLockout, now: () => t })
  return { guard, onLockout, advance: (ms: number) => (t += ms) }
}

describe('pairing code', () => {
  it('is six digits, crypto-random, zero-padded', () => {
    const codes = new Set(Array.from({ length: 200 }, generateCode))
    for (const c of codes) expect(c).toMatch(/^\d{6}$/)
    expect(codes.size).toBeGreaterThan(190)
    expect(isValidCode('000123')).toBe(true)
    for (const bad of ['12345', '1234567', '12a456', '', 123456]) expect(isValidCode(bad)).toBe(false)
  })

  it('compares in constant time, and takes spaces in what the user typed', () => {
    const tse = vi.mocked(crypto.timingSafeEqual)
    tse.mockClear()
    expect(codesEqual('482 913', CODE)).toBe(true)
    expect(codesEqual(' 482913 ', CODE)).toBe(true)
    expect(codesEqual('482914', CODE)).toBe(false)
    expect(tse).toHaveBeenCalledTimes(3)
    // never a match against a missing code, or with anything that is not six digits
    expect(codesEqual('', '')).toBe(false)
    expect(codesEqual('48291', CODE)).toBe(false)
    expect(codesEqual('4829133', CODE)).toBe(false)
    expect(codesEqual('48291x', CODE)).toBe(false)
  })
})

describe('pairing guard', () => {
  it('the right code pairs; a wrong one is counted', () => {
    const { guard } = guardAt()
    expect(guard.check(A, '000000', CODE)).toBe('wrong')
    expect(guard.check(A, CODE, CODE)).toBe('paired')
  })

  it(`refuses an address after ${PER_ADDRESS_WRONG_MAX} wrong codes in 60 s, even with the right code, until the minute is over`, () => {
    const { guard, advance } = guardAt()
    expect(PER_ADDRESS_WRONG_MAX).toBe(5)
    for (let i = 0; i < 5; i++) expect(guard.check(A, `00000${i}`, CODE)).toBe('wrong')
    expect(guard.check(A, CODE, CODE)).toBe('limited')
    expect(guard.check(A, '111111', CODE)).toBe('limited')
    // another address is not affected
    expect(guard.check(B, CODE, CODE)).toBe('paired')
    advance(59_999)
    expect(guard.check(A, CODE, CODE)).toBe('limited')
    advance(1)
    expect(guard.check(A, CODE, CODE)).toBe('paired')
  })

  it('the per-address window slides: wrong codes older than 60 s stop counting', () => {
    const { guard, advance } = guardAt()
    for (let i = 0; i < 4; i++) guard.check(A, '000000', CODE)
    advance(30_000)
    guard.check(A, '000000', CODE) // 5th, 30 s later
    advance(30_000) // the first four are now 60 s old
    for (let i = 0; i < 4; i++) expect(guard.check(A, '000000', CODE)).toBe('wrong')
    expect(guard.check(A, '000000', CODE)).toBe('limited')
  })

  it(`rotates the code after ${GLOBAL_WRONG_MAX} wrong codes in 10 minutes from any addresses, once`, () => {
    const { guard, onLockout, advance } = guardAt()
    expect(GLOBAL_WRONG_MAX).toBe(20)
    for (let i = 0; i < 19; i++) {
      expect(guard.check(`10.0.0.${i}`, '000000', CODE)).toBe('wrong')
      advance(30_000)
    }
    expect(onLockout).not.toHaveBeenCalled()
    expect(guard.check('10.0.0.99', '000000', CODE)).toBe('wrong')
    expect(onLockout).toHaveBeenCalledTimes(1)
    // the count starts again after the rotation (and its cooldown)
    advance(GLOBAL_COOLDOWN_MS)
    for (let i = 0; i < 19; i++) expect(guard.check(`10.0.1.${i}`, '000000', CODE)).toBe('wrong')
    expect(onLockout).toHaveBeenCalledTimes(1)
  })

  it(`after the rotation every address is refused for ${GLOBAL_COOLDOWN_MS / 60_000} minutes, unchecked and uncounted`, () => {
    const { guard, onLockout, advance } = guardAt()
    expect(GLOBAL_COOLDOWN_MS).toBe(5 * 60_000)
    for (let i = 0; i < 20; i++) guard.check(`10.0.0.${i}`, '000000', CODE)
    expect(onLockout).toHaveBeenCalledWith(1_000_000 + GLOBAL_COOLDOWN_MS)
    expect(guard.cooldownUntil()).toBe(1_000_000 + GLOBAL_COOLDOWN_MS)
    const tse = vi.mocked(crypto.timingSafeEqual)
    tse.mockClear()
    // a fresh address with the right code: still refused
    for (let i = 0; i < 50; i++) expect(guard.check(`10.0.2.${i}`, CODE, CODE)).toBe('limited')
    expect(tse).not.toHaveBeenCalled()
    expect(onLockout).toHaveBeenCalledTimes(1)
    advance(GLOBAL_COOLDOWN_MS - 1)
    expect(guard.check('10.0.3.1', CODE, CODE)).toBe('limited')
    advance(1)
    expect(guard.cooldownUntil()).toBeNull()
    expect(guard.check('10.0.3.1', CODE, CODE)).toBe('paired')
  })

  it('wrong codes older than 10 minutes do not count toward the rotation', () => {
    const { guard, onLockout, advance } = guardAt()
    for (let i = 0; i < 19; i++) guard.check(`10.0.0.${i}`, '000000', CODE)
    advance(600_000)
    guard.check('10.0.0.50', '000000', CODE)
    expect(onLockout).not.toHaveBeenCalled()
  })

  it('a refused (limited) attempt is not compared and does not count as a wrong code', () => {
    const { guard, onLockout } = guardAt()
    const tse = vi.mocked(crypto.timingSafeEqual)
    for (let i = 0; i < 5; i++) guard.check(A, '000000', CODE)
    tse.mockClear()
    for (let i = 0; i < 30; i++) expect(guard.check(A, '000000', CODE)).toBe('limited')
    expect(tse).not.toHaveBeenCalled()
    expect(onLockout).not.toHaveBeenCalled()
  })

  it('an IPv4-mapped address is the same address', () => {
    const { guard } = guardAt()
    for (let i = 0; i < 5; i++) guard.check(`::ffff:${A}`, '000000', CODE)
    expect(guard.check(A, CODE, CODE)).toBe('limited')
  })

  it('never pairs while there is no code (settings that could not be read)', () => {
    const { guard } = guardAt()
    expect(guard.check(A, '', '')).toBe('wrong')
  })
})

describe('pairing page', () => {
  it('is a small numeric form that posts to /pair, in English, without the code', () => {
    const html = pairingPage()
    expect(html).toContain('ENTER PAIRING CODE')
    expect(html).toMatch(/<form[^>]+method="post"[^>]+action="\/pair"/)
    expect(html).toMatch(/<input[^>]+name="code"[^>]+inputmode="numeric"/)
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>PAIR<\/button>/)
    expect(html).toMatch(/min-height:56px/)
    expect(html).not.toContain(CODE)
  })

  it('shows why the last try failed', () => {
    expect(pairingPage(WRONG_CODE)).toContain(WRONG_CODE)
    expect(pairingPage(TOO_MANY_TRIES)).toContain('TOO MANY TRIES — WAIT A MINUTE')
  })

  it('allows only its own inline script (it submits a code from the QR link), by hash', () => {
    const html = pairingPage()
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!
    const hash = crypto.createHash('sha256').update(script).digest('base64')
    expect(PAIRING_PAGE_CSP).toContain(`script-src 'sha256-${hash}'`)
    expect(PAIRING_PAGE_CSP).toContain("default-src 'none'")
    expect(PAIRING_PAGE_CSP).toContain("form-action 'self'")
    expect(script).toContain('code')
  })
})
