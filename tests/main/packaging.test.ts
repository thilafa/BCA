import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OCR_FILES } from '../../src/main/reader/paddle'

const ROOT = resolve(__dirname, '../..')
const read = (p: string): Buffer => readFileSync(resolve(ROOT, p))
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** width and height from a PNG's IHDR chunk */
const pngSize = (png: Buffer): [number, number] => [png.readUInt32BE(16), png.readUInt32BE(20)]

describe('electron-builder.yml', () => {
  // a Windows checkout may have CRLF line ends
  const config = read('electron-builder.yml').toString('utf8').replace(/\r\n/g, '\n')

  it('builds the per-user BCA installer from the built app, publishing nowhere by itself', () => {
    expect(config).toMatch(/^appId: io\.github\.thilafa\.bca$/m)
    expect(config).toMatch(/^productName: BCA$/m)
    expect(config).toMatch(/^directories:\n {2}output: dist$/m)
    expect(config).toMatch(/^ {2}oneClick: false$/m)
    expect(config).toMatch(/^ {2}perMachine: false$/m)
    // the assisted installer shows a "for me / for everyone" page; with elevation refused, "everyone" stays disabled
    // unless the installer was started as administrator, so a normal install is per-user with no admin prompt
    expect(config).toMatch(/^ {2}allowElevation: false$/m)
    // Windows x64 whatever the build host is
    expect(config).toMatch(/^win:\n {2}target:\n {4}- target: nsis\n {6}arch:\n {8}- x64$/m)
    expect(config).toMatch(/^ {2}allowToChangeInstallationDirectory: true$/m)
    expect(config).toContain('artifactName: BCA-Setup-${version}.${ext}')
    expect(config).toMatch(/^publish:\n {2}provider: github\n {2}owner: thilafa\n {2}repo: BCA$/m)
    expect(config).toMatch(/^ {2}releaseType: draft$/m)
    const pkg = JSON.parse(read('package.json').toString('utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['dist']).toBe('electron-vite build && electron-builder --win --publish never')
    expect(pkg.scripts['dist:dir']).toMatch(/--dir/)
    expect(pkg.scripts['dist:dir']).toMatch(/--publish never/)
    // resourcePath('app.asar', ...) finds the built app inside app.asar
    expect(config).not.toMatch(/^asar:/m)
  })

  it('ships the reference data (bodies included) and the OCR models next to app.asar', () => {
    expect(config).toMatch(/- from: data\/reference\n {4}to: data\/reference/)
    expect(config).toMatch(/- from: resources\/ocr\n {4}to: ocr/)
    for (const f of ['bodies.json', 'body-parents.json', 'locations.json', 'ships.json', 'commodities.json', 'cargo-grids.json', 'grid-faces.json', 'ship-speeds.json'])
      expect(existsSync(resolve(ROOT, 'data/reference', f)), f).toBe(true)
  })

  it('ships the notices and the license for About, and the build emits the bundled-package list', () => {
    expect(config).toMatch(/- from: THIRD_PARTY_NOTICES\.md\n {4}to: THIRD_PARTY_NOTICES\.md/)
    expect(config).toMatch(/- from: LICENSE\n {4}to: LICENSE/)
    for (const f of ['THIRD_PARTY_NOTICES.md', 'LICENSE']) expect(existsSync(resolve(ROOT, f)), f).toBe(true)
    expect(read('electron.vite.config.ts').toString('utf8')).toContain('bundledLicensesPlugin(__dirname)')
  })

  it('checks for the OCR models before building', () => {
    const pkg = JSON.parse(read('package.json').toString('utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['predist']).toBe('node scripts/check-ocr-models.mjs')
    expect(pkg.scripts['predist:dir']).toBe('node scripts/check-ocr-models.mjs')
  })

  it('checks after building that the packaged app loads every runtime package from app.asar', () => {
    const pkg = JSON.parse(read('package.json').toString('utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['postdist']).toBe('node scripts/check-packaged-deps.mjs --require-update-config')
    // a --dir build has no app-update.yml (electron-builder writes it only for an nsis build), so it is not required there
    expect(pkg.scripts['postdist:dir']).toBe('node scripts/check-packaged-deps.mjs')
  })

  it('unpacks the onnxruntime native files and leaves out every platform but win32/x64', () => {
    expect(config).toMatch(/^asarUnpack:\n {2}- node_modules\/onnxruntime-node\/bin\/\*\*$/m)
    expect(config).toContain("- '!node_modules/onnxruntime-node/bin/napi-v*/{darwin,linux}/**'")
    expect(config).toContain("- '!node_modules/onnxruntime-node/bin/napi-v*/win32/arm64/**'")
    // CPU inference only: the DirectML execution provider's DLLs are not needed (packaged OCR smoke, Task 1 report)
    expect(config).toContain("- '!node_modules/onnxruntime-node/bin/napi-v*/win32/x64/{DirectML.dll,dxcompiler.dll}'")
  })

  it("unpacks koffi's platform package, whose koffi.node the capture hotkey loads", () => {
    expect(config).toMatch(/^asarUnpack:\n(?: {2}.*\n)*? {2}- node_modules\/@koromix\/koffi-\*\/\*\*$/m)
  })
})

describe('app icon', () => {
  it('build/icon.ico holds 256, 128, 64, 48, 32 and 16 px images', () => {
    const ico = read('build/icon.ico')
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2)]).toEqual([0, 1]) // reserved, type icon
    const count = ico.readUInt16LE(4)
    const sizes: number[] = []
    for (let i = 0; i < count; i++) {
      const entry = 6 + i * 16
      const size = ico[entry] === 0 ? 256 : ico[entry]!
      expect(ico[entry + 1] === 0 ? 256 : ico[entry + 1]).toBe(size) // square
      const bytes = ico.readUInt32LE(entry + 8)
      const offset = ico.readUInt32LE(entry + 12)
      expect(offset + bytes).toBeLessThanOrEqual(ico.length)
      const image = ico.subarray(offset, offset + bytes)
      if (image.subarray(0, 8).equals(PNG_SIGNATURE)) expect(pngSize(image)).toEqual([size, size])
      else expect([image.readInt32LE(4), image.readInt32LE(8)]).toEqual([size, size * 2]) // BMP: XOR + AND mask height
      sizes.push(size)
    }
    expect(sizes.sort((a, b) => b - a)).toEqual([256, 128, 64, 48, 32, 16])
  })

  it('the web manifest PNG icons are 192 and 512 px', () => {
    for (const size of [192, 512]) {
      const png = read(`src/client/public/icon-${size}.png`)
      expect(png.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true)
      expect(pngSize(png)).toEqual([size, size])
    }
  })
})

describe('scripts/check-ocr-models.mjs', () => {
  const check = (dir: string) => spawnSync(process.execPath, [resolve(ROOT, 'scripts/check-ocr-models.mjs'), dir], { encoding: 'utf8' })

  it('fails with a pointer to the fetch script when a model file is missing, and passes when all are there', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bca-ocr-check-'))
    try {
      const missing = check(dir)
      expect(missing.status).toBe(1)
      expect(missing.stderr).toContain('scripts/fetch-ocr-models.mjs')
      for (const f of Object.values(OCR_FILES)) expect(missing.stderr).toContain(f)
      const files = Object.values(OCR_FILES)
      for (const f of files.slice(1)) writeFileSync(join(dir, f), 'x')
      const one = check(dir)
      expect(one.status).toBe(1)
      expect(one.stderr).toContain(files[0])
      writeFileSync(join(dir, files[0]!), 'x')
      const ok = check(dir)
      expect([ok.status, ok.stderr]).toEqual([0, ''])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    // three fresh Node processes: together they can pass 5 s while the whole suite loads the CPU
  }, 30_000)
})

describe('release workflow', () => {
  const workflow = read('.github/workflows/release.yml').toString('utf8').replace(/\r\n/g, '\n')

  it('runs on v* tags on Windows with Node 24 and publishes through electron-builder with the Actions token', () => {
    expect(workflow).toMatch(/^on:\n {2}push:\n {4}tags:\n {6}- 'v\*'$/m)
    expect(workflow).toMatch(/^ {4}runs-on: windows-latest$/m)
    expect(workflow).toContain('uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0')
    expect(workflow).toContain('uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0')
    expect(workflow).toMatch(/node-version: 24\n\s+cache: npm/)
    for (const step of ['npm ci', 'npm run fetch:ocr', 'npm test', 'npm run typecheck', 'npx electron-vite build']) {
      expect(workflow).toContain(`run: ${step}`)
    }
    // the unpacked app is checked (every runtime package loads from app.asar) before the installer is built from that
    // same folder and published; nothing else publishes
    // built with the installer (nsis) target, not --dir: only then does electron-builder write resources/app-update.yml, which
    // electron-updater needs; --prepackaged skips packing and never adds it
    expect(workflow).toContain('run: npx electron-builder --win --publish never')
    expect(workflow).not.toMatch(/electron-builder --win --dir/)
    expect(workflow).toContain('run: node scripts/check-packaged-deps.mjs --require-update-config')
    expect(workflow).toContain('run: npx electron-builder --win --prepackaged dist/win-unpacked --publish always')
    expect(workflow.match(/--publish always/g)).toHaveLength(1)
    expect(workflow).toMatch(/uses: actions\/checkout@[0-9a-f]{40} # v4\.4\.0\n\s+with:\n\s+persist-credentials: false/)
    // step order: install, tag check, models, tests, typecheck, model check, build, package, check the package, publish last
    const order = [
      'run: npm ci',
      'GITHUB_REF_NAME',
      'run: npm run fetch:ocr',
      'run: npm test',
      'run: npm run typecheck',
      'run: node scripts/check-ocr-models.mjs',
      'run: npx electron-vite build',
      'run: npx electron-builder --win --publish never',
      'run: node scripts/check-packaged-deps.mjs --require-update-config',
      'run: npx electron-builder --win --prepackaged dist/win-unpacked --publish always'
    ].map((s) => workflow.indexOf(s))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(workflow).toContain('GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}')
  })

  it('pins every action to a full commit SHA, its release named in a comment', () => {
    const uses = [...workflow.matchAll(/uses: (\S+)(.*)$/gm)]
    expect(uses).toHaveLength(2)
    for (const [, ref, comment] of uses) {
      expect(ref).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/)
      expect(comment).toMatch(/^ # v\d+\.\d+\.\d+$/)
    }
  })

  it('grants write access to the release job only and uses no other secret', () => {
    expect(workflow.match(/contents: write/g)).toHaveLength(1)
    expect(workflow).toMatch(/^ {4}permissions:\n {6}contents: write$/m)
    // the draft-release step and the publish step both use the Actions-provided token, and nothing else
    expect([...new Set(workflow.match(/secrets\.[A-Z_]+/g))]).toEqual(['secrets.GITHUB_TOKEN'])
  })
})
