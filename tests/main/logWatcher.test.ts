import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LogWatcher, type WatcherStatus } from '../../src/main/logWatcher'

const POLL = 20
let dir: string
let file: string
let watcher: LogWatcher | null

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-watch-'))
  file = join(dir, 'Game.log')
  watcher = null
})
afterEach(() => {
  watcher?.stop()
  rmSync(dir, { recursive: true, force: true })
})

async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

function watch(): string[] {
  const lines: string[] = []
  watcher = new LogWatcher(file, POLL)
  watcher.on('line', (l) => lines.push(l))
  watcher.start()
  return lines
}

describe('LogWatcher', () => {
  it('emits appended lines and skips content that existed at start', async () => {
    writeFileSync(file, 'old\n')
    const lines = watch()
    appendFileSync(file, 'one\ntwo\n')
    await until(() => lines.length === 2)
    expect(lines).toEqual(['one', 'two'])
  })

  it('holds a partial line until it is complete and strips CRLF', async () => {
    writeFileSync(file, '')
    const lines = watch()
    appendFileSync(file, 'first\r\nsec')
    await until(() => lines.length === 1)
    expect(lines).toEqual(['first'])
    appendFileSync(file, 'ond\r\n')
    await until(() => lines.length === 2)
    expect(lines).toEqual(['first', 'second'])
  })

  it('restarts from the top after truncation and emits only the new content', async () => {
    writeFileSync(file, 'a-long-first-line\nanother-long-line\n')
    const lines = watch()
    appendFileSync(file, 'before\n')
    await until(() => lines.length === 1)
    writeFileSync(file, 'new\n')
    await until(() => lines.length === 2)
    expect(lines).toEqual(['before', 'new'])
    appendFileSync(file, 'after\n')
    await until(() => lines.length === 3)
    expect(lines[2]).toBe('after')
  })

  it('reads a file that appears after start from its first line and reports status', async () => {
    const statuses: WatcherStatus[] = []
    const lines: string[] = []
    watcher = new LogWatcher(file, POLL)
    watcher.on('line', (l) => lines.push(l))
    watcher.on('status', (s) => statuses.push(s))
    watcher.start()
    expect(statuses[0]).toMatchObject({ connected: false, path: file })
    writeFileSync(file, 'hello\n')
    await until(() => lines.length === 1)
    expect(lines).toEqual(['hello'])
    expect(statuses.at(-1)).toEqual({ connected: true, path: file })
  })

  it('readAll returns the complete lines and the byte offset after the last newline', () => {
    writeFileSync(file, 'x\r\ny\n\nz\n')
    watcher = new LogWatcher(file, POLL)
    expect(watcher.readAll()).toEqual({ lines: ['x', 'y', 'z'], offset: 8 })
    writeFileSync(file, 'é\npart')
    expect(watcher.readAll()).toEqual({ lines: ['é'], offset: 3 })
    rmSync(file)
    expect(watcher.readAll()).toEqual({ lines: [], offset: 0 })
  })

  it('start(offset) tails from that offset, so a line still being written is not lost', async () => {
    writeFileSync(file, 'done\nhalf of a li')
    const lines: string[] = []
    watcher = new LogWatcher(file, POLL)
    watcher.on('line', (l) => lines.push(l))
    const { offset } = watcher.readAll()
    watcher.start(offset)
    appendFileSync(file, 'ne\nnext\n')
    await until(() => lines.length === 2)
    expect(lines).toEqual(['half of a line', 'next'])
  })

  it('stops emitting after stop()', async () => {
    writeFileSync(file, '')
    const lines = watch()
    watcher!.stop()
    appendFileSync(file, 'late\n')
    await new Promise((r) => setTimeout(r, POLL * 4))
    expect(lines).toEqual([])
  })
})
