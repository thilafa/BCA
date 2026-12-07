// Every stylesheet's braces close, and no style rule sits inside another one. The app's CSS is concatenated into one
// bundle: one missing `}` nests every later rule (overlay.css's transparent page among them) inside a selector that
// never matches, so the in-game overlay painted the whole display opaque (a merge lost the brace).
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..', 'src', 'client')

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? cssFiles(join(dir, e.name)) : e.name.endsWith('.css') ? [join(dir, e.name)] : []
  )
}

/** the problems in one stylesheet: an unmatched brace, or a style rule opened inside another style rule */
export function braceProblems(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (s) => ' '.repeat(s.length))
  const problems: string[] = []
  /** each open block: whether it is an at-rule (which may hold rules) */
  const open: { at: boolean; line: number }[] = []
  let start = 0
  const lineAt = (i: number): number => text.slice(0, i).split('\n').length
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '{') {
      const prelude = text.slice(start, i).trim()
      const at = prelude.startsWith('@')
      const parent = open[open.length - 1]
      // inside @keyframes the steps (from, 50%) are blocks too; only a style rule inside a style rule is wrong
      if (parent && !parent.at) problems.push(`line ${lineAt(i)}: "${prelude.split('\n').pop()}" opens inside the rule from line ${parent.line}`)
      open.push({ at, line: lineAt(i) })
      start = i + 1
    } else if (c === '}') {
      if (open.pop() === undefined) problems.push(`line ${lineAt(i)}: a "}" closes nothing`)
      start = i + 1
    } else if (c === ';') start = i + 1
  }
  for (const o of open) problems.push(`line ${o.line}: a block is never closed`)
  return problems
}

describe('client stylesheets', () => {
  it('finds a missing brace', () => {
    expect(braceProblems('.a > li {\n  color: red;\n.b {\n  color: blue;\n}\n')).toHaveLength(2)
    expect(braceProblems('@media (x) {\n  .a { color: red; }\n}\n@keyframes k { from { opacity: 0; } }')).toEqual([])
  })

  for (const file of cssFiles(root)) {
    it(`${relative(root, file)} closes every rule, and nests none`, () => {
      expect(braceProblems(readFileSync(file, 'utf8'))).toEqual([])
    })
  }
})
