export interface Finding {
  rule: string
  preview: string
}
export function scanText(path: string, text: string, forbidden?: string[]): Finding[]
export function checkPath(path: string): Finding[]
export function parseForbidden(text: string): string[]
export function scanHistory(repo: string, forbidden?: string[]): Array<Finding & { path: string; commit: string }> & { stats: { blobs: number; binary: number } }
export function decodeForbiddenFile(buf: Buffer): string
