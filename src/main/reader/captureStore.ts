// Keeps each read's capture and result for later evaluation: `<id>.png` and `<id>.read.json` in one folder.
// The owner may add `<id>.label.json` (the true values) by hand, and REPORT READ writes `<id>.report.json`; labelled
// and reported captures are never pruned. Nothing else is ever written here.
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { ReadResult } from '../../core/reader/types'

export const MAX_CAPTURE_FILES = 500

export interface CaptureStore {
  /** Saves the capture when storing is on, then prunes the oldest captures beyond the file limit. */
  save(png: Uint8Array, result: ReadResult): Promise<void>
  /** Reads which captures were reported before (`<id>.report.json`); a missing folder means none. */
  load(): Promise<void>
  /**
   * Writes `<id>.report.json` { at, contractId, fields } from `<id>.read.json`, which keeps the capture from being
   * pruned. False when the capture is not kept (never stored, pruned, or not a read id). A read reported before stays
   * as it was.
   */
  report(id: string, contractId: string, at: string): Promise<boolean>
  /** the reported read ids, oldest report first */
  reported(): string[]
  /** the absolute path of `<id>.png` when `id` is a read id (letters, digits, dashes); whether it exists is not checked */
  file(id: string): string | null
}

const SAFE_ID = /^[A-Za-z0-9-]+$/
const REPORT_SUFFIX = '.report.json'
/** the read id a file belongs to: "<id>.png", "<id>.read.json", "<id>.label.json", "<id>.report.json" */
const idOf = (file: string): string => file.slice(0, file.indexOf('.') < 0 ? file.length : file.indexOf('.'))
const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException | null)?.code === 'ENOENT'

export function createCaptureStore(opts: { dir: string; enabled: () => boolean; maxFiles?: number }): CaptureStore {
  const maxFiles = opts.maxFiles ?? MAX_CAPTURE_FILES
  const dir = resolve(opts.dir)
  /** reported read id → when it was reported (ISO); kept in report order */
  const reports = new Map<string, string>()
  /** saves and reports run one at a time, so a prune never removes a capture while it is being reported */
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task)
    queue = run.catch(() => {})
    return run
  }

  /**
   * Removes whole captures, oldest first (by their oldest file), until at most maxFiles files remain. A capture
   * the owner labelled (`<id>.label.json`) or reported (`<id>.report.json`) is never removed, and only files are
   * counted or removed.
   */
  async function prune(): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true })
    const files = entries.filter((e) => e.isFile()).map((e) => e.name)
    if (files.length <= maxFiles) return
    const captures = new Map<string, { files: string[]; mtime: number; kept: boolean }>()
    for (const file of files) {
      const { mtimeMs } = await stat(join(dir, file))
      const c = captures.get(idOf(file)) ?? { files: [], mtime: Infinity, kept: false }
      c.files.push(file)
      c.mtime = Math.min(c.mtime, mtimeMs)
      c.kept ||= file.endsWith('.label.json') || file.endsWith(REPORT_SUFFIX)
      captures.set(idOf(file), c)
    }
    let count = files.length
    const prunable = [...captures.values()].filter((c) => !c.kept)
    for (const c of prunable.sort((a, b) => a.mtime - b.mtime)) {
      if (count <= maxFiles) break
      for (const file of c.files) await rm(join(dir, file), { force: true })
      count -= c.files.length
    }
  }

  return {
    save(png, result) {
      return serial(async () => {
        if (!opts.enabled()) return
        if (!SAFE_ID.test(result.id)) throw new Error('capture id must be letters, digits and dashes')
        await mkdir(dir, { recursive: true })
        await writeFile(join(dir, `${result.id}.png`), png)
        await writeFile(join(dir, `${result.id}.read.json`), JSON.stringify(result, null, 2))
        await prune()
      })
    },

    async load() {
      let names: string[]
      try {
        names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name)
      } catch (e) {
        if (isMissing(e)) return
        throw e
      }
      const found: { id: string; at: string }[] = []
      for (const name of names) {
        const id = name.slice(0, -REPORT_SUFFIX.length)
        if (!name.endsWith(REPORT_SUFFIX) || !SAFE_ID.test(id)) continue
        let at = ''
        try {
          const parsed: unknown = JSON.parse(await readFile(join(dir, name), 'utf8'))
          const value = (parsed as { at?: unknown } | null)?.at
          if (typeof value === 'string') at = value
        } catch {
          // an unreadable report still keeps its capture; it sorts first
        }
        found.push({ id, at })
      }
      reports.clear()
      for (const r of found.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) reports.set(r.id, r.at)
    },

    report(id, contractId, at) {
      return serial(async () => {
        if (!SAFE_ID.test(id)) return false
        if (reports.has(id)) return true
        let read: ReadResult
        try {
          read = JSON.parse(await readFile(join(dir, `${id}.read.json`), 'utf8')) as ReadResult
          await stat(join(dir, `${id}.png`))
        } catch (e) {
          // a capture pruned (or never stored), or a read file that is not JSON, is not a capture to keep
          if (isMissing(e) || e instanceof SyntaxError) return false
          throw e
        }
        await writeFile(join(dir, `${id}${REPORT_SUFFIX}`), JSON.stringify({ at, contractId, fields: read.fields }, null, 2))
        reports.set(id, at)
        return true
      })
    },

    reported: () => [...reports.keys()],

    file: (id) => (SAFE_ID.test(id) ? join(dir, `${id}.png`) : null)
  }
}
