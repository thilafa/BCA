// Adapted from SuperCargo (MIT) — src/main/installDetect.ts
// Finds Star Citizen installs by scanning fixed drives for a StarCitizen folder with channel folders.
import { execSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'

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

function isChannelDir(p: string): boolean {
  if (CHANNEL_ORDER.includes(path.basename(p).toUpperCase())) return true
  try {
    return fs.existsSync(path.join(p, 'build_manifest.id'))
  } catch {
    return false
  }
}

function looksLikeScRoot(p: string): boolean {
  try {
    return fs.readdirSync(p, { withFileTypes: true }).some((c) => c.isDirectory() && isChannelDir(path.join(p, c.name)))
  } catch {
    return false
  }
}

function findScRoots(scanRoot: string): string[] {
  const roots: string[] = []
  const queue: Array<[string, number]> = [[scanRoot, 0]]
  while (queue.length) {
    const [current, depth] = queue.shift()!
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const nameLower = entry.name.toLowerCase()
      if (SKIP_DIRS.has(nameLower)) continue
      const full = path.join(current, entry.name)
      if (SC_ROOT_NAMES.has(nameLower) && looksLikeScRoot(full)) {
        roots.push(full)
        continue // never descend into an install
      }
      if (depth + 1 < SCAN_MAX_DEPTH) queue.push([full, depth + 1])
    }
  }
  return roots
}

function fixedDrives(): string[] {
  try {
    const out = execSync(
      'powershell -NoProfile -Command "Get-CimInstance Win32_LogicalDisk -Filter \\"DriveType=3\\" | Select-Object -ExpandProperty DeviceID"',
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
    if (fs.existsSync(root)) drives.push(root)
  }
  return drives
}

/** Scans the given directories for installs; the first hit per channel wins. Known channels sort first. */
export function scanForInstalls(scanRoots: string[]): DetectedInstall[] {
  const found = new Map<string, string>()
  for (const scanRoot of scanRoots) {
    for (const scRoot of findScRoots(scanRoot)) {
      let children: fs.Dirent[]
      try {
        children = fs.readdirSync(scRoot, { withFileTypes: true })
      } catch {
        continue
      }
      for (const child of children) {
        const channelDir = path.join(scRoot, child.name)
        if (!child.isDirectory() || !isChannelDir(channelDir)) continue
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

/** Installed channels and their Game.log paths. Windows only; empty elsewhere. */
export function detectInstalls(): DetectedInstall[] {
  return process.platform === 'win32' ? scanForInstalls(fixedDrives()) : []
}
