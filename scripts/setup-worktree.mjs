// Makes a git worktree of BCA a complete, independent copy: its own node_modules (installed with `npm ci`, never a
// junction or symlink to the main checkout) and the git-ignored files the tests and `npm run dist:dir` need, copied
// from the main checkout.
//
// A junction node_modules packs an incomplete app (electron-builder misses packages such as fs-extra), and
// `git worktree remove --force` on a worktree that holds one can delete the main checkout's node_modules.
//
// Usage (inside a worktree):
//   node scripts/setup-worktree.mjs           set the worktree up
//   node scripts/setup-worktree.mjs --force   also re-run `npm ci` when node_modules is already a real folder
//   node scripts/setup-worktree.mjs --check   only report whether the worktree is ready (exit 1 if not)
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, realpathSync, rmdirSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)

// the same list as scripts/check-ocr-models.mjs (and OCR_FILES in src/main/reader/paddle.ts)
export const OCR_FILES = ['det.onnx', 'rec.onnx', 'rec.yml']

/** 'missing' | 'link' (symlink or Windows junction) | 'dir' | 'other' for an fs.lstatSync result (or null) */
export function classifyEntry(stat) {
  if (!stat) return 'missing'
  if (stat.isSymbolicLink()) return 'link'
  if (stat.isDirectory()) return 'dir'
  return 'other'
}

/** the OCR model files missing (or empty) in a folder */
export function missingOcrFiles(dir) {
  return OCR_FILES.filter((f) => !existsSync(join(dir, f)) || statSync(join(dir, f)).size === 0)
}

function lstatOrNull(path) {
  try {
    return lstatSync(path)
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || '').trim()}`)
  return r.stdout.trim()
}

function samePath(a, b) {
  const norm = (p) => realpathSync(p).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b)
}

/** removes a symlink or junction itself, never what it points to */
function removeLink(path) {
  if (classifyEntry(lstatOrNull(path)) !== 'link') throw new Error(`${path} is not a link; refusing to remove it`)
  try {
    unlinkSync(path)
  } catch (err) {
    // some Windows directory links only go with rmdir; non-recursive, so it never touches the target's contents
    if (!['EPERM', 'EISDIR', 'EACCES'].includes(err.code)) throw err
    rmdirSync(path)
  }
  if (lstatOrNull(path) !== null) throw new Error(`${path} is still there after removing the link`)
}

function main(argv) {
  const check = argv.includes('--check')
  const force = argv.includes('--force')
  const here = git(['rev-parse', '--show-toplevel'], process.cwd())
  const commonDir = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], here)
  const mainCheckout = dirname(commonDir)
  const isMain = samePath(here, mainCheckout)
  const nodeModules = join(here, 'node_modules')
  const ocrDir = join(here, 'resources', 'ocr')

  if (check) {
    const nm = classifyEntry(lstatOrNull(nodeModules))
    const ocrMissing = missingOcrFiles(ocrDir)
    console.log(`checkout:     ${here}${isMain ? ' (main checkout)' : ` (worktree of ${mainCheckout})`}`)
    console.log(`node_modules: ${nm === 'dir' ? 'real folder' : nm === 'link' ? 'LINK (junction/symlink) — not ready' : nm}`)
    console.log(`OCR models:   ${ocrMissing.length === 0 ? 'present' : `MISSING ${ocrMissing.join(', ')}`}`)
    const ready = nm === 'dir' && ocrMissing.length === 0
    console.log(ready ? 'Ready.' : 'Not ready: run `npm run setup:worktree`.')
    return ready ? 0 : 1
  }

  if (isMain) {
    console.log(`${here} is the main checkout; nothing to do (run this inside a worktree).`)
    return 0
  }

  const done = []

  // 1. node_modules: a real folder of its own
  let nm = classifyEntry(lstatOrNull(nodeModules))
  if (nm === 'link') {
    removeLink(nodeModules)
    done.push('removed the node_modules link (its target was not touched)')
    nm = 'missing'
  } else if (nm === 'other') {
    throw new Error(`${nodeModules} is neither a folder nor a link; remove it by hand`)
  }
  if (nm === 'missing' || force) {
    console.log('Running npm ci…')
    const r = spawnSync('npm', ['ci'], { cwd: here, stdio: 'inherit', shell: process.platform === 'win32' })
    if (r.status !== 0) throw new Error(`npm ci failed (exit ${r.status})`)
    done.push('installed node_modules with npm ci')
  } else {
    done.push('node_modules is already a real folder; kept it (--force re-runs npm ci)')
  }

  // 2. git-ignored files copied (never linked) from the main checkout
  if (missingOcrFiles(ocrDir).length > 0) {
    const src = join(mainCheckout, 'resources', 'ocr')
    const srcMissing = missingOcrFiles(src)
    if (srcMissing.length > 0) {
      throw new Error(`OCR models missing here and in ${src} (${srcMissing.join(', ')}); run \`npm run fetch:ocr\``)
    }
    cpSync(src, ocrDir, { recursive: true, force: false })
    done.push('copied the OCR models from the main checkout')
  } else {
    done.push('OCR models already present')
  }

  const holoSrc = join(mainCheckout, '.cache', 'holo')
  const holoDst = join(here, '.cache', 'holo')
  if (!existsSync(holoDst) && existsSync(holoSrc)) {
    cpSync(holoSrc, holoDst, { recursive: true, force: false })
    done.push('copied .cache/holo (dev hologram models)')
  }

  const agentsSrc = join(mainCheckout, 'AGENTS.md')
  const agentsDst = join(here, 'AGENTS.md')
  if (!existsSync(agentsDst) && existsSync(agentsSrc)) {
    cpSync(agentsSrc, agentsDst)
    done.push('copied AGENTS.md')
  }

  console.log(`\nWorktree ${here} is set up:`)
  for (const line of done) console.log(`- ${line}`)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  try {
    process.exit(main(process.argv.slice(2)))
  } catch (err) {
    console.error(`setup-worktree: ${err.message}`)
    process.exit(1)
  }
}
