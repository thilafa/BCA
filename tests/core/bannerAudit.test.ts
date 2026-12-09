import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Owner rule (2026-11-30): every banner goes away. A confirmation hides by itself after 10 s and has ✕; an error has
 * DISMISS and hides after 30 s; a pending item (a contract, a route or hold warning) has DISMISS that holds until its
 * situation changes; persistent status (top band chips, UPDATE READY) stays as it is. src/client/components/banners.tsx
 * holds the timers and the dismissals; the behaviour is tested in tests/client/banners.test.tsx.
 *
 * This audit lists every `.banner` element in src/client with what makes it go away. A new banner fails the count
 * until it is added here with its treatment, and each file must still carry the markers of its treatment.
 */
const INVENTORY: Record<string, { banners: string[]; markers: string[] }> = {
  'App.tsx': { banners: ['route recalculated after a contract panel APPLY (confirmation, useRecalcNotice: 10 s + ✕)'], markers: ['useRecalcNotice', 'Dismiss notice', 'ErrorBanner'] },
  'components/AutoAddBanner.tsx': { banners: ['ADDED / UPDATED / LOADED (confirmation: 10 s + ✕; a refused UNDO: 30 s + DISMISS)'], markers: ['AUTO_ADD_BANNER_MS', 'ERROR_BANNER_MS', 'Dismiss notice', 'DISMISS'] },
  'components/FreightReview.tsx': { banners: ['FREIGHT READ (a read to review: REVIEW or DISCARD)'], markers: ['DISCARD'] },
  'components/ReadBanner.tsx': {
    banners: ['READ TIMED OUT (error: 30 s + DISMISS)', 'READ FAILED (error: 30 s + DISMISS)', 'READ · MATCHED / NEW CONTRACT (a read to review: REVIEW or DISMISS)'],
    markers: ['ERROR_BANNER_MS', 'DISMISS']
  },
  'components/ServerDownBanner.tsx': {
    banners: ['BCA IS NOT RUNNING ON THE PC / LOST CONNECTION TO BCA (persistent status: while the link is lost; it goes by itself on reconnect)'],
    markers: ['useServerDown', 'SERVER_DOWN_GRACE_MS']
  },
  'components/UpdateBanner.tsx': { banners: ['UPDATE READY (persistent status: ✕ per version, left as is)'], markers: ['DISMISS UPDATE NOTICE', 'ErrorBanner'] },
  'components/banners.tsx': {
    banners: [
      'ErrorBanner (error: 30 s + DISMISS): SCAN refusal (App), Manifest error, ARCHIVE RUN refusal, Route and Hold errors, Settings errors, About check errors, RESTART FAILED'
    ],
    markers: ['ERROR_BANNER_MS', 'DISMISS']
  },
  'components/manifest/EarningsSummary.tsx': {
    banners: ['ARCHIVE RUN? (a question: ARCHIVE or CANCEL)', 'RUN ARCHIVED (confirmation: 10 s + ✕)'],
    markers: ['RUN_ARCHIVED_BANNER_MS', 'CANCEL', 'Dismiss notice', 'ErrorBanner']
  },
  'components/hold/HeldStopView.tsx': {
    banners: ['HOLDING <PLACE> · CONFIRMED FROM THE GAME (persistent status: while the server holds the stop; NEXT STOP or an arrival elsewhere releases it)'],
    markers: ['NEXT STOP', 'onRelease']
  },
  'components/route/StopAdvance.tsx': {
    banners: [
      'YOU LEFT <STOP> · <n> SCU NOT RECORDED (pending: until DONE, PARTIAL or NOT DONE answers it; never recorded on its own)',
      'LEFT AT <PLACE> · <n> SCU (pending: DISMISS until it changes)',
      'NOTHING TO UNDO on Route and Hold (confirmation: 10 s + ✕)'
    ],
    markers: ['NOT DONE', 'useDismissed', 'DISMISS', 'CONFIRMATION_BANNER_MS', 'Dismiss notice']
  },
  'components/route/RouteHeader.tsx': { banners: ['OFF-GRID — DROP FIRST (pending: DISMISS until it changes)', 'NO ROUTE WITHOUT LOADING OVER THE GRID (pending: DISMISS until it changes)'], markers: ['useDismissed', 'DISMISS'] },
  'screens/HoldScreen.tsx': {
    banners: [
      'ENTER SCU HERE FIRST prompt (DISMISS)',
      'hold plan warnings (pending: DISMISS until it changes)',
      'BOXES LOADED AT <PLACE> · <HH:MM> (SHOW IN HOLD status: CLEAR, any other focus choice, or leaving the Hold ends it)'
    ],
    markers: ['useDismissed', 'setAsk(null)', 'ErrorBanner', 'CLEAR']
  },
  'screens/ManifestScreen.tsx': {
    banners: [
      'NO SHIP SELECTED (pending: DISMISS until a ship is chosen)',
      'UNFITTABLE CARGO / CARGO NOT IN ROUTE (pending: DISMISS until it changes)',
      'ROUTE RECALCULATED (confirmation, useRecalcNotice: 10 s + ✕)',
      'NOTHING TO UNDO (confirmation: 10 s + ✕)',
      'ALL DELIVERED · MARK COMPLETE? (pending: DISMISS until delivered again after changes)',
      'NO OBJECTIVES PARSED (pending: DISMISS until it gains objectives)'
    ],
    markers: ['useDismissed', 'CONFIRMATION_BANNER_MS', 'useRecalcNotice', 'ErrorBanner', 'DISMISS']
  },
  'screens/SettingsScreen.tsx': { banners: ['the LAN error, e.g. PORT <n> IS IN USE — CHOOSE ANOTHER (persistent status: shown while the server reports it)'], markers: ['status.lanError', 'InlineError'] },
  'screens/RouteScreen.tsx': {
    banners: [
      'NOT IN ROUTE · <SCU> <COMMODITY> AT <PLACE> (pending: DISMISS until it changes; AUTO-ORDER when the manual order leaves it out)',
      'N OBJECTIVES NOT ROUTED (pending: DISMISS until it changes)',
      'ROUTE RECALCULATED (confirmation, useRecalcNotice: 10 s + ✕)'
    ],
    markers: ['useDismissed', 'useRecalcNotice', 'ErrorBanner', 'AUTO-ORDER']
  }
}

const ROOT = join(__dirname, '../../src/client')
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

describe('banner audit', () => {
  it('every banner in src/client is inventoried with how it goes away', () => {
    const found: Record<string, number> = {}
    for (const file of sourceFiles(ROOT)) {
      const n = [...readFileSync(file, 'utf8').matchAll(/className=(?:"|\{`)banner[ "`]/g)].length
      if (n > 0) found[relative(ROOT, file).replace(/\\/g, '/')] = n
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(INVENTORY).map(([f, e]) => [f, e.banners.length])))
  })

  it('each file still carries the markers of its treatment', () => {
    for (const [file, { markers }] of Object.entries(INVENTORY)) {
      const text = readFileSync(join(ROOT, file), 'utf8')
      for (const m of markers) expect(text.includes(m), `${file}: ${m}`).toBe(true)
    }
  })
})
