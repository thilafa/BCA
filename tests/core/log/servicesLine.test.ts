import { describe, expect, it } from 'vitest'
import { parseProductVersion, parseServicesPort } from '@core/log/servicesLine'

describe('servicesLine', () => {
  it('reads the port', () => {
    expect(parseServicesPort('<2026-11-20T10:00:00.000Z> [Notice] <GameTelemetry> Local services server is running on 127.0.0.1:2942')).toBe(2942)
    expect(parseServicesPort('… Local services server is running on 127.0.0.1:50051 [Team]')).toBe(50051)
  })
  it('ignores other hosts, bad ports and other lines', () => {
    expect(parseServicesPort('Local services server listens on 0.0.0.0:2942: other computers…')).toBeNull()
    expect(parseServicesPort('Local services server is running on 127.0.0.1:99999')).toBeNull()
    expect(parseServicesPort('Local services server is running on 127.0.0.1:0')).toBeNull()
    expect(parseServicesPort('<…> [Notice] <Join PU> address[1.2.3.4] port[64300]')).toBeNull()
  })
  it('reads the build', () => {
    expect(parseProductVersion('<2026-12-04T19:02:12.251Z> ProductVersion: 4.10.201.48085')).toBe('4.10.201.48085')
    expect(parseProductVersion('<2026-12-04T19:02:12.251Z> [Notice] something else')).toBeNull()
  })
})
