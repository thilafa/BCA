import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx|css)$/.test(n) ? [p] : []
  })

describe('no question marks in place of values', () => {
  it('src has no FRONT?, REWARD ? or MAX BOX ?', () => {
    const hits = walk('src').filter((f) => /FRONT\?|REWARD \?|MAX BOX \?/.test(readFileSync(f, 'utf8')))
    expect(hits).toEqual([])
  })
})
