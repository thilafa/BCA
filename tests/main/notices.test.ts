import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assembleNotices, LIST_MISSING, loadNotices } from '../../src/main/notices'

describe('assembleNotices', () => {
  it('joins notices, license and the package list under separators', () => {
    const out = assembleNotices({ notices: 'N text', license: 'L text', list: 'P text' })
    expect(out).toContain('THIRD-PARTY NOTICES')
    expect(out.indexOf('N text')).toBeLessThan(out.indexOf('L text'))
    expect(out.indexOf('L text')).toBeLessThan(out.indexOf('P text'))
    expect(out).toContain('====')
  })
  it('replaces a missing package list by the build sentence', () => {
    expect(assembleNotices({ notices: 'N', license: 'L', list: null })).toContain('Bundled package list is generated when BCA is built.')
    expect(LIST_MISSING).toBe('Bundled package list is generated when BCA is built.')
  })
})

describe('loadNotices', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bca-notices-'))
    writeFileSync(join(dir, 'n.md'), 'notice body')
    writeFileSync(join(dir, 'l'), 'license body')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('reads the three files, and never fails when one is missing', async () => {
    const files = { notices: join(dir, 'n.md'), license: join(dir, 'l'), list: join(dir, 'absent.txt') }
    const out = await loadNotices(files)
    expect(out).toContain('notice body')
    expect(out).toContain('license body')
    expect(out).toContain(LIST_MISSING)
    const none = await loadNotices({ notices: join(dir, 'x'), license: join(dir, 'y'), list: join(dir, 'z') })
    expect(none).toContain('could not be read')
  })
})
