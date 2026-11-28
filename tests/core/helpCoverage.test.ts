import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HELP } from '../../src/client/help/helpText'

const ROOT = join(__dirname, '../../src/client')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

describe('help catalog', () => {
  it('every help text is used', () => {
    // `help="id"` in JSX and `help: 'id'` in a table of controls (also outside JSX, e.g. the Manifest view list)
    const used = new Set<string>()
    for (const file of sourceFiles(ROOT)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/\bhelp(?:=|:\s*)["']([\w.]+)["']/g)) used.add(m[1]!)
    }
    // EarningsSummary names its scope tips in a Record<EarnScope, HelpId>: its values are quoted ids too
    const earn = readFileSync(join(ROOT, 'components/manifest/EarningsSummary.tsx'), 'utf8')
    for (const m of earn.matchAll(/:\s*'(earn\.scope\.\w+)'/g)) used.add(m[1]!)
    expect(Object.keys(HELP).filter((id) => !used.has(id)).sort()).toEqual([])
  })
})
