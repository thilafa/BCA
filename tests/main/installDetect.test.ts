import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectInstalls, scanForInstalls } from '../../src/main/installDetect'

let root = ''
afterEach(() => rmSync(root, { recursive: true, force: true }))

function makeInstall(): string {
  root = mkdtempSync(join(tmpdir(), 'bca-install-'))
  const sc = join(root, 'Games', 'StarCitizen')
  mkdirSync(join(sc, 'PTU'), { recursive: true })
  mkdirSync(join(sc, 'LIVE'), { recursive: true })
  mkdirSync(join(sc, 'Custom'), { recursive: true })
  writeFileSync(join(sc, 'Custom', 'build_manifest.id'), '')
  mkdirSync(join(sc, 'Not A Channel'), { recursive: true })
  return sc
}

describe('scanForInstalls', () => {
  it('finds channel folders under a StarCitizen folder, known channels first', async () => {
    const sc = makeInstall()
    expect(await scanForInstalls([root])).toEqual([
      { channel: 'LIVE', logPath: join(sc, 'LIVE', 'Game.log') },
      { channel: 'PTU', logPath: join(sc, 'PTU', 'Game.log') },
      { channel: 'CUSTOM', logPath: join(sc, 'Custom', 'Game.log') }
    ])
  })

  it('returns nothing when there is no install', async () => {
    root = mkdtempSync(join(tmpdir(), 'bca-install-'))
    expect(await scanForInstalls([root])).toEqual([])
  })

  it('skips unreadable scan roots', async () => {
    root = mkdtempSync(join(tmpdir(), 'bca-install-'))
    expect(await scanForInstalls([join(root, 'missing')])).toEqual([])
  })
})

describe('detectInstalls', () => {
  it('scans the listed drives asynchronously on Windows', async () => {
    const sc = makeInstall()
    const listDrives = vi.fn(async () => [root])
    const pending = detectInstalls({ platform: 'win32', listDrives })
    expect(pending).toBeInstanceOf(Promise)
    expect((await pending).map((i) => i.logPath)).toEqual([
      join(sc, 'LIVE', 'Game.log'),
      join(sc, 'PTU', 'Game.log'),
      join(sc, 'Custom', 'Game.log')
    ])
    expect(listDrives).toHaveBeenCalledTimes(1)
  })

  it('returns nothing off Windows without listing drives', async () => {
    root = mkdtempSync(join(tmpdir(), 'bca-install-'))
    const listDrives = vi.fn(async () => [root])
    expect(await detectInstalls({ platform: 'linux', listDrives })).toEqual([])
    expect(listDrives).not.toHaveBeenCalled()
  })
})
