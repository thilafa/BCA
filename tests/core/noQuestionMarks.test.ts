import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx|css)$/.test(n) ? [p] : []
  })

describe('no question marks in place of values', () => {
  it('src has no FRONT?, REWARD ? or MAX BOX ?', () => {
    const hits = walk(resolve(__dirname, '../../src')).filter((f) => /FRONT\?|REWARD \?|MAX BOX \?/.test(readFileSync(f, 'utf8')))
    expect(hits).toEqual([])
  })

  it('every chip letter is drawn only when the destination has one (no ? for an unknown destination)', () => {
    const lines = walk(resolve(__dirname, '../../src')).flatMap((f) => readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.includes('className="hold-chip-letter')))
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.filter((l) => !/\{\w+ && <span className="hold-chip-letter/.test(l))).toEqual([])
  })
})
