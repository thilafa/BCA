// Adapted from SuperCargo (MIT) — src/main/logWatcher.ts
import { EventEmitter } from 'node:events'
import * as fs from 'node:fs'
import { StringDecoder } from 'node:string_decoder'

export const POLL_INTERVAL_MS = 200

export interface WatcherStatus {
  connected: boolean
  path: string
  error?: string
}

export interface LogWatcherEvents {
  line: (line: string) => void
  status: (status: WatcherStatus) => void
}

/**
 * Tails a log file by polling. Emits each complete new line, tolerates partial lines and CRLF,
 * and restarts from the top of the new content when the file is truncated or replaced.
 * A file that already exists at start() is not replayed (use readAll() for that); one that
 * appears later is read from its first byte.
 */
export class LogWatcher extends EventEmitter {
  private timer: NodeJS.Timeout | null = null
  private position = 0
  private lastIno = 0
  private seen = false
  private connected: boolean | null = null
  private lastError: string | undefined
  private pending = ''
  private decoder = new StringDecoder('utf8')

  constructor(
    private readonly path: string,
    private readonly pollMs: number = POLL_INTERVAL_MS
  ) {
    super()
  }

  start(): void {
    this.stop()
    this.tick()
    this.timer = setInterval(() => this.tick(), this.pollMs)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.seen = false
    this.connected = null
    this.lastError = undefined
    this.resetBuffer()
  }

  /** The whole current file as lines, for resync. Empty when the file cannot be read. */
  readAll(): string[] {
    try {
      return fs.readFileSync(this.path, 'utf8').split(/\r?\n/).filter(Boolean)
    } catch {
      return []
    }
  }

  private resetBuffer(): void {
    this.pending = ''
    this.decoder = new StringDecoder('utf8')
  }

  private setStatus(connected: boolean, error?: string): void {
    if (connected === this.connected && error === this.lastError) return
    this.connected = connected
    this.lastError = error
    this.emit('status', error ? { connected, path: this.path, error } : { connected, path: this.path })
  }

  private tick(): void {
    let st: fs.Stats
    try {
      st = fs.statSync(this.path)
    } catch {
      this.seen = false
      this.setStatus(false, 'log file not found')
      return
    }

    if (!this.seen) {
      // existing content at start is not replayed; a file that shows up later is read whole
      this.position = this.connected === null ? st.size : 0
      this.lastIno = st.ino
      this.resetBuffer()
      this.seen = true
    } else if (st.size < this.position || (st.ino !== 0 && this.lastIno !== 0 && st.ino !== this.lastIno)) {
      this.position = 0
      this.lastIno = st.ino
      this.resetBuffer()
    }

    try {
      if (st.size > this.position) this.readFrom(st.size)
      this.setStatus(true)
    } catch (e) {
      this.setStatus(false, `read failed: ${(e as Error).message}`)
    }
  }

  private readFrom(size: number): void {
    const fd = fs.openSync(this.path, 'r')
    try {
      const chunk = Buffer.alloc(size - this.position)
      const read = fs.readSync(fd, chunk, 0, chunk.length, this.position)
      this.position += read
      this.pending += this.decoder.write(chunk.subarray(0, read))
    } finally {
      fs.closeSync(fd)
    }
    const lastNewline = this.pending.lastIndexOf('\n')
    if (lastNewline < 0) return
    const block = this.pending.slice(0, lastNewline + 1)
    this.pending = this.pending.slice(lastNewline + 1)
    for (const line of block.split(/\r?\n/)) {
      if (line) this.emit('line', line)
    }
  }
}

export interface LogWatcher {
  on<K extends keyof LogWatcherEvents>(event: K, listener: LogWatcherEvents[K]): this
  emit<K extends keyof LogWatcherEvents>(event: K, ...args: Parameters<LogWatcherEvents[K]>): boolean
}
