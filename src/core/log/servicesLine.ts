// Game.log lines that say how to reach the game's local telemetry server and which build is running.

const SERVICES_PORT = /Local services server is running on 127\.0\.0\.1:(\d+)(?!\d)/
const PRODUCT_VERSION = /^<[^>]*> ProductVersion: (\S+)/

/** The port of the game's local services server, or null for any other line, another host or a port outside 1-65535. */
export function parseServicesPort(line: string): number | null {
  const match = SERVICES_PORT.exec(line)
  if (!match) return null
  const port = Number(match[1])
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null
}

/** The game build (`4.10.201.48085`) of a `ProductVersion:` line, or null. */
export function parseProductVersion(line: string): string | null {
  return PRODUCT_VERSION.exec(line)?.[1] ?? null
}
