// Runs before every test file (vitest.config.mts): a test may reach this PC only. fetch and the http/https
// request functions throw for any other host before anything is sent, so no test can call a paid API or leak a
// key, even when a client was not injected.
import type * as http from 'node:http'
import type * as https from 'node:https'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { networkInterfaces } from 'node:os'

const GUARDED = Symbol.for('bca.noNetwork')
const require = createRequire(import.meta.url)

/** this PC: localhost names, loopback, the unspecified address and the addresses of its own interfaces */
function isThisPc(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (h === '' || h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '::' || h === '0.0.0.0' || /^127\./.test(h)) return true
  return Object.values(networkInterfaces()).some((list) => (list ?? []).some((a) => a.address.toLowerCase() === h))
}

const refuse = (host: string): Error => new Error(`TESTS MAY NOT REACH THE NETWORK: ${host}`)

/** The host of an http(s).request/get call: `(url, options?, cb?)` or `(options, cb?)`; options win over the url. */
function requestHost(args: unknown[]): string {
  const [first, second] = args
  const options = (typeof first === 'object' && first !== null && !(first instanceof URL) ? first : typeof second === 'object' && second !== null ? second : {}) as {
    hostname?: string | null
    host?: string | null
  }
  if (options.hostname) return options.hostname
  if (options.host) return options.host
  if (typeof first === 'string' || first instanceof URL) return new URL(first).hostname
  return 'localhost'
}

function guard(module: typeof http | typeof https): void {
  for (const name of ['request', 'get'] as const) {
    const original = module[name] as (...args: unknown[]) => http.ClientRequest
    ;(module as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
      const host = requestHost(args)
      if (!isThisPc(host)) throw refuse(host)
      return original(...args)
    }
  }
}

const g = globalThis as unknown as Record<symbol, boolean>
if (!g[GUARDED]) {
  g[GUARDED] = true
  // the CommonJS module objects (what libraries require), then the ES module views of them
  guard(require('node:http') as typeof http)
  guard(require('node:https') as typeof https)
  syncBuiltinESMExports()
  const originalFetch = globalThis.fetch
  globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
    let host: string | null = null
    try {
      host = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).hostname
    } catch {
      // not an absolute URL: fetch itself rejects it
    }
    if (host !== null && !isThisPc(host)) return Promise.reject(refuse(host))
    return originalFetch(input, init)
  }
}
