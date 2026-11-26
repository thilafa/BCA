// Adapted from SuperCargo (MIT) — src/main/installDetect.ts
// Finds Star Citizen installs by scanning fixed drives for a StarCitizen folder with channel folders.
import { execFile } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface DetectedInstall {
  channel: string
  logPath: string
}

const SCAN_MAX_DEPTH = 4

const SKIP_DIRS = new Set(
  [
    'Windows',
    'Windows.old',
    'WinSxS',
    '$Recycle.Bin',
    '$WinREAgent',
    '$SysReset',
    '$GetCurrent',
    'System Volume Information',
    'Config.Msi',
    'Recovery',
    'Boot',
    'ProgramData',
    'AppData',
    'PerfLogs',
    'OneDriveTemp',
    'node_modules',
    '.git',
    '.svn',
    '.hg'
  ].map((s) => s.toLowerCase())
)

const SC_ROOT_NAMES = new Set(['starcitizen', 'star citizen'])
const CHANNEL_ORDER = ['LIVE', 'PTU', 'EPTU', 'HOTFIX', 'TECH-PREVIEW']

const readDirs = async (p: string): Promise<fs.Dirent[]> => {
  try {
    return (await fs.promises.readdir(p, { withFileTypes: true })).filter((e) => e.isDirectory())
  } catch {
    return []
  }
}

async function isChannelDir(p: string): Promise<boolean> {
  if (CHANNEL_ORDER.includes(path.basename(p).toUpperCase())) return true
  try {
    await fs.promises.access(path.join(p, 'build_manifest.id'))
    return true
  } catch {
    return false
  }
}

async function looksLikeScRoot(p: string): Promise<boolean> {
  for (const c of await readDirs(p)) if (await isChannelDir(path.join(p, c.name))) return true
  return false
}

async function findScRoots(scanRoot: string): Promise<string[]> {
  const roots: string[] = []
  const queue: Array<[string, number]> = [[scanRoot, 0]]
  while (queue.length) {
    const [current, depth] = queue.shift()!
    const entries = await readDirs(current)
    for (const entry of entries) {
      const nameLower = entry.name.toLowerCase()
      if (SKIP_DIRS.has(nameLower)) continue
      const full = path.join(current, entry.name)
      if (SC_ROOT_NAMES.has(nameLower) && (await looksLikeScRoot(full))) {
        roots.push(full)
        continue // never descend into an install
      }
      if (depth + 1 < SCAN_MAX_DEPTH) queue.push([full, depth + 1])
    }
  }
  return roots
}

async function fixedDrives(): Promise<string[]> {
  try {
    const { stdout: out } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-Command', "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object -ExpandProperty DeviceID"],
      { encoding: 'utf8', timeout: 8000, windowsHide: true }
    )
    const drives = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => /^[A-Za-z]:$/.test(s))
      .map((s) => s.toUpperCase() + '\\')
    if (drives.length) return drives
  } catch {
    /* fall through to probing */
  }
  const drives: string[] = []
  for (let c = 'A'.charCodeAt(0); c <= 'Z'.charCodeAt(0); c++) {
    const root = String.fromCharCode(c) + ':\\'
    if (await fs.promises.access(root).then(() => true, () => false)) drives.push(root)
  }
  return drives
}

/** Scans the given directories for installs; the first hit per channel wins. Known channels sort first. */
export async function scanForInstalls(scanRoots: string[]): Promise<DetectedInstall[]> {
  const found = new Map<string, string>()
  for (const scanRoot of scanRoots) {
    for (const scRoot of await findScRoots(scanRoot)) {
      for (const child of await readDirs(scRoot)) {
        const channelDir = path.join(scRoot, child.name)
        if (!(await isChannelDir(channelDir))) continue
        const channel = child.name.toUpperCase()
        if (!found.has(channel)) found.set(channel, path.join(channelDir, 'Game.log'))
      }
    }
  }
  const rank = (c: string): number => (CHANNEL_ORDER.includes(c) ? CHANNEL_ORDER.indexOf(c) : CHANNEL_ORDER.length)
  return [...found]
    .map(([channel, logPath]) => ({ channel, logPath }))
    .sort((a, b) => rank(a.channel) - rank(b.channel) || a.channel.localeCompare(b.channel))
}

export interface DetectOptions {
  platform?: NodeJS.Platform
  /** the roots to scan; defaults to the fixed drives */
  listDrives?: () => Promise<string[]>
}

/** Installed channels and their Game.log paths, scanned without blocking. Windows only; empty elsewhere. */
export async function detectInstalls(opts: DetectOptions = {}): Promise<DetectedInstall[]> {
  if ((opts.platform ?? process.platform) !== 'win32') return []
  return scanForInstalls(await (opts.listDrives ?? fixedDrives)())
}
