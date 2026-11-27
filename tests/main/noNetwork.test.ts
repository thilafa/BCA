import * as http from 'node:http'
import * as https from 'node:https'
import { describe, expect, it } from 'vitest'

// tests/setup/noNetwork.ts runs before every test file: nothing may reach a host off this PC
describe('the test network guard', () => {
  it('fetch to another host throws before any request is made', async () => {
    await expect(fetch('https://api.anthropic.com/v1/messages')).rejects.toThrow('TESTS MAY NOT REACH THE NETWORK: api.anthropic.com')
    await expect(fetch(new URL('http://example.com/'))).rejects.toThrow('example.com')
    await expect(fetch(new Request('https://example.org/x'))).rejects.toThrow('example.org')
  })

  it('http and https requests to another host throw', () => {
    expect(() => https.request('https://api.openai.com/v1/responses')).toThrow('TESTS MAY NOT REACH THE NETWORK: api.openai.com')
    expect(() => https.get({ hostname: 'example.com', path: '/' })).toThrow('example.com')
    expect(() => http.request({ host: 'example.com', port: 80 })).toThrow('example.com')
    expect(() => http.get('http://example.net/')).toThrow('example.net')
  })

  it('this PC is still reachable', async () => {
    const server = http.createServer((_, res) => res.end('ok'))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    const { port } = server.address() as { port: number }
    try {
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok')
      expect(await (await fetch(`http://localhost:${port}/`)).text()).toBe('ok')
    } finally {
      await new Promise((r) => server.close(r))
    }
  })
})
