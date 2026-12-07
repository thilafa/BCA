import { lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { classifyEntry, missingOcrFiles, OCR_FILES } from '../../scripts/setup-worktree.mjs'
import { OCR_FILES as PADDLE_OCR_FILES } from '../../src/main/reader/paddle'

const root = mkdtempSync(join(tmpdir(), 'bca-setup-worktree-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('setup-worktree', () => {
  it('classifies a node_modules entry as missing, a real folder, a link or something else', () => {
    const dir = join(root, 'real')
    mkdirSync(dir)
    const file = join(root, 'file')
    writeFileSync(file, 'x')
    const link = join(root, 'link')
    // 'junction' is what worktrees used to get on Windows; elsewhere it is a plain directory symlink
    symlinkSync(dir, link, 'junction')

    expect(classifyEntry(null)).toBe('missing')
    expect(classifyEntry(lstatSync(dir))).toBe('dir')
    expect(classifyEntry(lstatSync(link))).toBe('link')
    expect(classifyEntry(lstatSync(file))).toBe('other')
  })

  it('checks the same OCR model files the reader loads', () => {
    expect([...OCR_FILES].sort()).toEqual(Object.values(PADDLE_OCR_FILES).sort())
  })

  it('lists OCR model files that are missing or empty', () => {
    const ocr = join(root, 'ocr')
    mkdirSync(ocr)
    expect(missingOcrFiles(ocr)).toEqual(OCR_FILES)
    writeFileSync(join(ocr, 'det.onnx'), 'model')
    writeFileSync(join(ocr, 'rec.onnx'), '')
    expect(missingOcrFiles(ocr)).toEqual(['rec.onnx', 'rec.yml'])
  })
})
