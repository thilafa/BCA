import type { Stats } from 'node:fs'

export const OCR_FILES: string[]
export function classifyEntry(stat: Stats | null): 'missing' | 'link' | 'dir' | 'other'
export function missingOcrFiles(dir: string): string[]
