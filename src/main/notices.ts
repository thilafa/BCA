// The text GET /notices serves: THIRD_PARTY_NOTICES.md, BCA's LICENSE and the license list generated at build time.
import { readFile } from 'node:fs/promises'

/** Shown in place of the generated list when it does not exist (plain `npm run dev`, before any build). */
export const LIST_MISSING = 'Bundled package list is generated when BCA is built.'

const rule = (title: string): string => `${'='.repeat(72)}\n${title}\n${'='.repeat(72)}`

/** The three parts joined under clear headings; a part that could not be read is replaced by a plain sentence. */
export function assembleNotices(parts: { notices: string | null; license: string | null; list: string | null }): string {
  return [
    rule('THIRD-PARTY NOTICES'),
    (parts.notices ?? 'THIRD_PARTY_NOTICES.md could not be read.').trim(),
    rule('BCA LICENSE'),
    (parts.license ?? 'LICENSE could not be read.').trim(),
    rule('BUNDLED OPEN-SOURCE PACKAGES'),
    (parts.list ?? LIST_MISSING).trim()
  ].join('\n\n') + '\n'
}

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8')
  } catch {
    return null
  }
}

/** Reads the three files named here (and only these) on every call; the text is small and changes with the app version. */
export async function loadNotices(files: { notices: string; license: string; list: string }): Promise<string> {
  const [notices, license, list] = await Promise.all([readOrNull(files.notices), readOrNull(files.license), readOrNull(files.list)])
  return assembleNotices({ notices, license, list })
}
