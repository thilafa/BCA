import * as crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { entryPage, entryPageCsp, HTTP_CHOICE_COOKIE, PROBE_PATH, USE_HTTP_PATH } from '../../src/main/entryPage'

const scripts = (html: string): string[] => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!)

describe('entry page', () => {
  it('names the cookie and the two paths as the brief says', () => {
    expect([HTTP_CHOICE_COOKIE, PROBE_PATH, USE_HTTP_PATH]).toEqual(['bca_http', '/https-probe', '/use-http'])
  })

  it('the CSP hash matches its one inline script, and allows nothing else but its style and the HTTPS probe', () => {
    const page = entryPage()
    const [script, ...rest] = scripts(page)
    expect(rest).toEqual([])
    const hash = crypto.createHash('sha256').update(script!).digest('base64')
    expect(entryPageCsp('192.168.1.20:4787')).toBe(
      `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; connect-src https://192.168.1.20:4787; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`
    )
  })

  it('shows CONNECTING… first, and the card with the mockup copy and both actions', () => {
    const page = entryPage()
    expect(page).toContain('BCA · CONNECTING…')
    for (const copy of ['CERTIFICATE NOT INSTALLED', 'INSTALL CERTIFICATE', 'ONCE PER DEVICE · ABOUT A MINUTE', 'CONTINUE WITHOUT HTTPS', 'WORKS THE SAME · THE CONNECTION IS NOT ENCRYPTED']) {
      expect(page).toContain(copy)
    }
    expect(page).toContain('href="/setup"')
    expect(page).toContain(`href="${USE_HTTP_PATH}"`)
    // the card stays hidden until the probe fails
    expect(page).toMatch(/id="card"[^>]*hidden/)
  })

  it('the script probes HTTPS on the same host with a 2.5 s abort and keeps path and query', () => {
    const script = scripts(entryPage())[0]!
    expect(script).toContain("'https://'+location.host")
    expect(script).toContain(PROBE_PATH)
    expect(script).toContain("mode:'no-cors'")
    expect(script).toContain("cache:'no-store'")
    expect(script).toContain('2500')
    expect(script).toContain('location.replace(')
    expect(script).toContain('location.pathname+location.search')
    expect(script).toContain(`'${USE_HTTP_PATH}?to='+encodeURIComponent(`)
  })

  it('carries no address, token or code: the page is the same for every host', () => {
    const page = entryPage()
    expect(page).not.toMatch(/\d+\.\d+\.\d+\.\d+/)
    expect(page).not.toMatch(/token|code=/i)
  })

  it('touch targets are at least 56 px and it needs no external font', () => {
    const page = entryPage()
    expect(page).toContain('min-height:56px')
    // never wider than a 320 px screen: the card shrinks with the viewport
    expect(page).toContain('main{width:min(100%,28rem);min-width:0}')
    expect(page).not.toMatch(/fonts\.googleapis|@import|<link/)
  })
})
