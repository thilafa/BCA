import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanForInstalls } from '../../src/main/installDetect'

let root = ''
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('scanForInstalls', () => {
  it('finds channel folders under a StarCitizen folder, known channels first', () => {
    root = mkdtempSync(join(tmpdir(), 'bca-install-'))
    const sc = join(root, 'Games', 'StarCitizen')
    mkdirSync(join(sc, 'PTU'), { recursive: true })
    mkdirSync(join(sc, 'LIVE'), { recursive: true })
    mkdirSync(join(sc, 'Custom'), { recursive: true })
    writeFileSync(join(sc, 'Custom', 'build_manifest.id'), '')
    mkdirSync(join(sc, 'Not A Channel'), { recursive: true })
    expect(scanForInstalls([root])).toEqual([
      { channel: 'LIVE', logPath: join(sc, 'LIVE', 'Game.log') },
      { channel: 'PTU', logPath: join(sc, 'PTU', 'Game.log') },
      { channel: 'CUSTOM', logPath: join(sc, 'Custom', 'Game.log') }
    ])
  })

  it('returns nothing when there is no install', () => {
    root = mkdtempSync(join(tmpdir(), 'bca-install-'))
    expect(scanForInstalls([root])).toEqual([])
  })
})
