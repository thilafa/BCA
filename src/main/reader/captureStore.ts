// Keeps each read's capture and result for later evaluation: `<id>.png` and `<id>.read.json` in one folder.
// The owner may add `<id>.label.json` (the true values) by hand; nothing else is ever written here.
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ReadResult } from '../../core/reader/types'

export const MAX_CAPTURE_FILES = 500

export interface CaptureStore {
  /** Saves the capture when storing is on, then prunes the oldest captures beyond the file limit. */
  save(png: Uint8Array, result: ReadResult): Promise<void>
}

const SAFE_ID = /^[A-Za-z0-9-]+$/
/** the read id a file belongs to: "<id>.png", "<id>.read.json", "<id>.label.json" */
const idOf = (file: string): string => file.slice(0, file.indexOf('.') < 0 ? file.length : file.indexOf('.'))

export function createCaptureStore(opts: { dir: string; enabled: () => boolean; maxFiles?: number }): CaptureStore {
  const maxFiles = opts.maxFiles ?? MAX_CAPTURE_FILES

  /** Removes whole captures, oldest first (by their oldest file), until at most maxFiles files remain. */
  async function prune(): Promise<void> {
    const files = await readdir(opts.dir)
    if (files.length <= maxFiles) return
    const captures = new Map<string, { files: string[]; mtime: number }>()
    for (const file of files) {
      const { mtimeMs } = await stat(join(opts.dir, file))
      const c = captures.get(idOf(file)) ?? { files: [], mtime: Infinity }
      c.files.push(file)
      c.mtime = Math.min(c.mtime, mtimeMs)
      captures.set(idOf(file), c)
    }
    let count = files.length
    for (const c of [...captures.values()].sort((a, b) => a.mtime - b.mtime)) {
      if (count <= maxFiles) break
      for (const file of c.files) await rm(join(opts.dir, file), { force: true })
      count -= c.files.length
    }
  }

  return {
    async save(png, result) {
      if (!opts.enabled()) return
      if (!SAFE_ID.test(result.id)) throw new Error('capture id must be letters, digits and dashes')
      await mkdir(opts.dir, { recursive: true })
      await writeFile(join(opts.dir, `${result.id}.png`), png)
      await writeFile(join(opts.dir, `${result.id}.read.json`), JSON.stringify(result, null, 2))
      await prune()
    }
  }
}
