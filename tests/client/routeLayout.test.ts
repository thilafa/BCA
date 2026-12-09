import css from '../../src/client/theme.css?raw'
import { describe, expect, it } from 'vitest'

// MC-R13: the Route screen on short and narrow viewports (Fire HD 10 with Silk bars ~1280×690, small
// tablets 960×600). jsdom does no layout: these check the rules; the browser check is the controller's.

/** the bodies of every `@media <query> { … }` block (brace-matched), joined */
function media(query: string): string {
  const head = `@media ${query} {`
  const bodies: string[] = []
  for (let start = css.indexOf(head); start >= 0; start = css.indexOf(head, start + 1)) {
    const open = css.indexOf('{', start)
    let depth = 0
    for (let i = open; i < css.length; i++) {
      if (css[i] === '{') depth++
      else if (css[i] === '}' && --depth === 0) {
        bodies.push(css.slice(open + 1, i))
        break
      }
    }
  }
  return bodies.join('\n')
}

/** the declarations of `selector { … }` in a block of rules, as a property map */
function rule(block: string, selector: string): Record<string, string> {
  // the selector starts a rule (a descendant selector ending in it does not count)
  const re = new RegExp(`(?:^|[},]|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&')}\\s*\\{([^}]*)\\}`)
  const body = re.exec(block)?.[1] ?? ''
  const out: Record<string, string> = {}
  for (const decl of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const [prop, ...value] = decl.split(':')
    if (prop && value.length > 0) out[prop.trim()] = value.join(':').trim()
  }
  return out
}

/** the declarations of every rule (outside @media) whose selector list includes exactly `selector`, merged in order */
function merged(selector: string): Record<string, string> {
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*\s*\}/g, '')
  const out: Record<string, string> = {}
  const re = /([^{}]+)\{([^}]*)\}/g
  for (let m = re.exec(flat); m; m = re.exec(flat)) {
    if (!m[1]!.split(',').some((s) => s.trim() === selector)) continue
    for (const decl of m[2]!.split(';')) {
      const [prop, ...value] = decl.split(':')
      if (prop && value.length > 0) out[prop.trim()] = value.join(':').trim()
    }
  }
  return out
}

const short = media('(max-height: 820px)')
/**
 * the NEXT STOP header's give-way (route layout spec): at every size — the one-row header from 900 px wide and on short
 * screens, the portrait header's first row (Task 4). Unconditional rules, kept in place after the base header rules
 */
const giveWay = css.slice(css.indexOf("The NEXT STOP header's give-way"), css.indexOf('below 1280 px wide the map zone is too narrow'))
// the slice hangs on two comments: if either moves, indexOf gives -1 and the slice silently becomes another region
if (!giveWay.includes('.next-title') || !giveWay.includes('.next-stop .chip-row')) throw new Error("routeLayout.test: the give-way slice lost its anchors")
/** below 1280 px wide the map zone is too narrow beside the system tabs: the message stack goes under them */
const underTabs = media('(max-width: 1279px)')
const narrow = media('(max-width: 1100px)')
const narrowest = media('(max-width: 899px)')
/** the Route side column wherever height is scarce: short viewports and the portrait tablet (Polish 5) */
const scarce = media('(max-height: 820px), (max-width: 899px)')

describe('short viewports (max-height: 820px: the Fire HD 10 in full screen and with Silk bars)', () => {
  it('exist', () => expect(short).not.toBe(''))

  it('keep the NEXT STOP header on one row: the name ellipsizes, totals and buttons never shrink', () => {
    // route layout: the one-row header and its give-way hold at every height from 900 px wide (and on short screens)
    expect(merged('.route-header')['flex-wrap']).toBe('nowrap')
    expect(rule(giveWay, '.next-stop')).toMatchObject({ 'flex-wrap': 'nowrap', 'min-width': '0' })
    expect(rule(giveWay, '.next-name')).toMatchObject({ 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis', 'min-width': '0' })
    for (const sel of ['.route-totals', '.order-toggle']) expect(rule(giveWay, sel).flex, sel).toBe('none')
    // STOP DONE is the row's item through its help tip's anchor (Polish 6), which never shrinks at any size
    expect(merged('.tip-anchor:has(> .stop-done)').flex).toBe('none')
    expect(rule(giveWay, '.next-name').flex).toBe('none')
    // the short screens keep their compact type
    expect(rule(short, '.next-name')['font-size']).toBe('28px')
  })

  it('give way in order: the FROM line first, down to a floor for the name, then the PICK/DROP chips, each ellipsized whole (Polish 5)', () => {
    // basis 0 and a floor: the title takes the room the chips leave, and never shrinks under the floor
    expect(rule(giveWay, '.next-title')).toMatchObject({ flex: '1 1 0', 'max-width': 'fit-content' })
    expect(parseFloat(rule(giveWay, '.next-title')['min-width']!)).toBeGreaterThanOrEqual(150)
    // the chips shrink with an ellipsis (title on each chip), never clipped mid-glyph by their row
    expect(rule(giveWay, '.next-stop .chip-row')).toMatchObject({ 'min-width': '0', 'white-space': 'nowrap' })
    expect(rule(giveWay, '.next-stop .chip-row').overflow).toBeUndefined()
    expect(rule(giveWay, '.next-stop .chip-drop')).toMatchObject({ 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis' })
    // a zero chip (muted DROP 0) is left out of the one-row header
    expect(rule(giveWay, '.next-stop .chip-row > .zero').display).toBe('none')
  })

  it('give the map no height floor (the canvas fills the pane, the controls line up with it)', () => {
    expect(rule(short, '.map-canvas')['min-height']).toBe('0')
    expect(rule(short, '.stop-scroll')['min-height']).toBe('0')
  })

  it('keep the hold timeline as bars: shorter (one token), the percent above each, no heading or index row (Polish 5)', () => {
    expect(scarce).not.toBe('')
    expect(rule(scarce, '.hold-timeline > h2').display).toBe('none')
    expect(rule(scarce, '.hold-index').display).toBe('none')
    // every bar's height is one token; the compact layout lowers it, never to a chip
    expect(rule(css, '.hold-track').height).toBe('var(--hold-bar-h)')
    expect(rule(css, '.hold-timeline')['--hold-bar-h']).toBe('64px')
    expect(parseFloat(rule(scarce, '.hold-timeline')['--hold-bar-h']!)).toBeGreaterThanOrEqual(32)
    // the percent keeps its own line above the bar, not painted over it
    expect(rule(scarce, '.hold-pct').position).toBeUndefined()
    expect(rule(short, '.hold-pct').position).toBeUndefined()
    expect(rule(short, '.hold-track').height).toBeUndefined()
  })
})

describe('the compact stop card (Polish 1 §7): number | name, PICK | DROP, link | ▲ ▼ in a ~250 px column', () => {
  it('lays the card out as number, body and ▲/▼; the body stacks its three lines', () => {
    expect(rule(css, '.stop-card')).toMatchObject({ display: 'grid', 'grid-template-columns': 'auto minmax(0, 1fr) auto' })
    expect(rule(css, '.stop-body')).toMatchObject({ display: 'grid', 'min-width': '0' })
    expect(rule(css, '.stop-move')['flex-direction']).toBe('column')
    // no compact layout regroups the card any more
    for (const block of [short, narrow, narrowest]) expect(rule(block, '.stop-card')['grid-template-areas'], 'grid areas').toBeUndefined()
  })

  it('the number is a large drag handle that keeps touch scrolling for the list off it', () => {
    expect(rule(css, '.stop-number')).toMatchObject({ 'touch-action': 'none', cursor: 'grab' })
    expect(parseFloat(rule(css, '.stop-number')['font-size']!)).toBeGreaterThanOrEqual(32)
  })

  it('keeps the name on one line, ellipsized, with the elevator after it', () => {
    expect(rule(css, '.stop-title')).toMatchObject({ display: 'flex', 'flex-wrap': 'nowrap', 'min-width': '0' })
    expect(rule(css, '.stop-name')).toMatchObject({ 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' })
  })

  it('draws a ~14 px elevator icon with an invisible 56 px tap area', () => {
    const badge = rule(css, '.elevator-badge.compact')
    expect(badge).toMatchObject({ 'min-width': '0', 'min-height': '0', padding: '0' })
    expect(parseFloat(badge.width!)).toBeLessThanOrEqual(20)
    expect(parseFloat(badge.height!)).toBeLessThanOrEqual(20)
    expect(rule(css, '.elevator-badge.compact::after')).toMatchObject({ position: 'absolute', width: 'var(--touch)', height: 'var(--touch)' })
  })

  it('the elevator tap area reaches toward the name only, centred on the title line, and ▲/▼ always win (I2)', () => {
    const area = rule(css, '.elevator-badge.compact::after')
    // anchored at the icon's right edge: it grows left, over the name, never right toward ▲/▼
    expect(area.right).toBe('0')
    expect(area.left).toBeUndefined()
    // centred on the title line: it covers the PICK/DROP label line least (above, the card gap and padding)
    expect(area.top).toBe('50%')
    expect(area.transform).toBe('translateY(-50%)')
    expect(rule(css, '.stop-move')).toMatchObject({ position: 'relative', 'z-index': '1' })
  })

  it('later cards paint over earlier ones, so a tap area that leaves its card never covers the next card', () => {
    expect(rule(css, '.stop-card').position).toBe('relative')
  })

  it('keeps every PICK | DROP line inside its block: one line each, ellipsized as a safety net (I1)', () => {
    expect(rule(css, '.stop-side')).toMatchObject({ 'min-width': '0', overflow: 'hidden' })
    expect(rule(css, '.stop-side > span')).toMatchObject({ 'max-width': '100%', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' })
    // the label line carries EST ("PICK · EST") in the narrow label face
    expect(rule(css, '.side-label')['font-family']).toBe('var(--font-label)')
  })

  it('splits PICK | DROP into two equal blocks: pick SCU cyan, drop SCU primary text, a muted dash and box count, amber EST', () => {
    expect(rule(css, '.stop-sides')).toMatchObject({ display: 'grid', 'grid-template-columns': 'minmax(0, 1fr) minmax(0, 1fr)' })
    expect(rule(css, '.stop-side.pick .side-scu').color).toBe('var(--cyan)')
    expect(rule(css, '.stop-side.drop .side-scu').color).toBe('var(--text)')
    expect(rule(css, '.stop-side .side-scu.none').color).toBe('var(--text-2)')
    expect(rule(css, '.side-boxes').color).toBe('var(--text-2)')
    expect(rule(css, '.side-est').color).toBe('var(--amber)')
  })

  it('makes the contract link small, underlined and cyan, its text one ellipsized line', () => {
    expect(rule(css, '.stop-link')).toMatchObject({ color: 'var(--cyan)', 'min-width': 'var(--touch)' })
    expect(rule(css, '.stop-link-text')).toMatchObject({
      'text-decoration': 'underline',
      'min-width': '0',
      overflow: 'hidden',
      'text-overflow': 'ellipsis',
      'white-space': 'nowrap'
    })
  })

  it('keeps the compact card: 4 px bottom padding, not grown for the link (§7 exception to the 56 px rule)', () => {
    expect(rule(css, '.stop-card').padding).toBe('4px 4px 4px 0')
  })

  it("gives the link's tap area all the room below PICK | DROP inside its own card, never over the box line", () => {
    // the body fills the card's row, and the link line takes what is left below PICK | DROP
    expect(rule(css, '.stop-body')).toMatchObject({ 'align-self': 'stretch', 'grid-template-rows': 'auto auto 1fr' })
    expect(rule(css, '.stop-links')).toMatchObject({ 'align-self': 'stretch', 'align-items': 'flex-end' })
    // the link fills that row, its text at the bottom
    expect(rule(css, '.stop-link')).toMatchObject({ 'align-self': 'stretch', display: 'flex', 'align-items': 'flex-end' })
    const [up, , down] = rule(css, '.stop-link').padding!.split(' ').map(parseFloat)
    expect(rule(css, '.stop-link').margin).toBe(`-${up}px 0 -${down}px`)
    // up: only the body gap (the box line is just above it); down: only the card's bottom padding
    expect(up).toBeLessThanOrEqual(parseFloat(rule(css, '.stop-body').gap!))
    expect(down).toBeLessThanOrEqual(parseFloat(rule(css, '.stop-card').padding!.split(' ')[2]!))
    expect(up! + down!).toBeGreaterThan(0)
  })
})

describe('narrow viewports (max-width: 1100px): no horizontal page scroll down to 900 px', () => {
  it('exist', () => expect(narrow).not.toBe(''))

  it('give the side column a fixed 340 px (400 px wider) and wrap the legend between its hints (its copy kept)', () => {
    expect(rule(css, '.route-body')['grid-template-columns']).toBe('minmax(0, 1fr) 400px')
    expect(rule(narrow, '.route-body')['grid-template-columns']).toBe('minmax(0, 1fr) 340px')
    expect(rule(narrow, '.map-legend')['min-width']).toBe('0')
    expect(rule(narrow, '.map-legend')['white-space']).toBeUndefined()
    expect(rule(css, '.map-legend-hint')['white-space']).toBe('nowrap')
  })

  it('stack the map over the list below 900 px', () => {
    expect(rule(narrowest, '.route-body')['grid-template-columns']).toBe('minmax(0, 1fr)')
    expect(rule(narrowest, '.route-body')['grid-template-rows']).toBe('minmax(220px, 32vh) minmax(0, 1fr)')
  })

  it('the hold timeline has one fixed block size and the map zone anchors the message stack', () => {
    expect(rule(css, '.hold-timeline')).toMatchObject({ height: 'calc(var(--hold-bar-h) + 104px)', flex: 'none' })
    expect(rule(scarce, '.hold-timeline').height).toBe('calc(var(--hold-bar-h) + 32px)')
    expect(rule(css, '.route-map-zone').position).toBe('relative')
    expect(rule(css, '.hold-bar.placeholder .hold-track').border).toMatch(/dashed var\(--hairline\)/)
  })
})

describe('the message stack over the map (route layout spec)', () => {
  it('lets the map take pointer events (Review Focus 2): only the messages take them', () => {
    const stack = rule(css, '.route-messages')
    expect(stack['pointer-events']).toBe('none')
    expect(stack.position).toBe('absolute')
    expect(rule(css, '.route-messages > *')['pointer-events']).toBe('auto')
  })

  it('sits at the top left, clear of the system tabs, at most 60 % of the map zone, scrolling inside itself', () => {
    expect(rule(css, '.route-messages')).toMatchObject({ top: '12px', left: '12px', width: 'min(560px, calc(100% - 380px))', 'max-height': '60%', 'overflow-y': 'auto' })
    // a narrower map zone: under the tabs, the zone's width
    expect(underTabs).not.toBe('')
    expect(rule(underTabs, '.route-messages')).toMatchObject({ top: '78px', width: 'min(560px, calc(100% - 24px))' })
  })

  it("nothing in the stack is wider than the stack: one column the stack's width, its messages free to shrink", () => {
    expect(rule(css, '.route-messages')['grid-template-columns']).toBe('minmax(0, 1fr)')
    expect(rule(css, '.route-messages > *')['min-width']).toBe('0')
  })

  it("a banner in the stack: message and list at full width, wrapping; its buttons on their own row at the right", () => {
    expect(rule(css, '.route-messages > .banner')['flex-wrap']).toBe('wrap')
    // the message's span and its list share one rule (the selector list ends in the list)
    expect(css).toMatch(/\.route-messages > \.banner > span,\s*\.route-messages > \.banner > ul \{/)
    expect(rule(css, '.route-messages > .banner > ul')).toMatchObject({ flex: '1 1 100%', 'min-width': '0', 'overflow-wrap': 'anywhere' })
    expect(rule(css, '.route-messages > .banner > :is(span, ul) + button')['margin-left']).toBe('auto')
    // the STOP DONE panel's summary, actions and rows wrap within it
    for (const sel of ['.stop-done-summary', '.stop-done-actions', '.stop-done-row', '.stop-done-boxes']) expect(rule(css, sel)['flex-wrap'], sel).toBe('wrap')
  })

  it('STOP DONE takes up to the map zone height, its action row sticky (Review Focus 1)', () => {
    expect(rule(css, '.route-messages:has(.stop-done-panel)')['max-height']).toBe('calc(100% - 24px)')
    expect(rule(css, '.route-messages .stop-done-panel')).toMatchObject({ 'max-height': 'none', overflow: 'visible' })
    expect(rule(css, '.stop-done-panel .sticky-actions')).toMatchObject({ position: 'sticky', bottom: '0' })
  })

  it('below 900 px STOP DONE is a sheet over the whole body, over a dimming backdrop that takes the taps', () => {
    // fixed over the viewport's foot: the map zone's clip-path and its stacking context are lifted while it is open
    expect(rule(narrowest, '.route-messages:has(.stop-done-panel)')).toMatchObject({ position: 'fixed', inset: 'auto 0 0 0', width: 'auto', 'max-height': '75vh' })
    expect(rule(narrowest, '.route-map-zone:has(> .route-sheet-backdrop)')).toMatchObject({ 'clip-path': 'none', 'z-index': '8' })
    expect(rule(css, '.route-sheet-backdrop').display).toBe('none')
    const backdrop = rule(narrowest, '.route-sheet-backdrop')
    expect(backdrop).toMatchObject({ display: 'block', position: 'fixed', inset: '0', 'pointer-events': 'auto' })
    expect(backdrop.background).toMatch(/^rgb\(0 0 0 \/ \d+%\)$/)
    // under the sheet (the stack's z-index 5), over the map's controls (1) and loading cover (inside the canvas)
    expect(Number(backdrop['z-index'])).toBeLessThan(Number(rule(css, '.route-messages')['z-index']))
  })

  it('the portrait header keeps two fixed rows: the stop on one, totals and buttons on the other', () => {
    expect(rule(narrowest, '.route-header')['flex-wrap']).toBe('wrap')
    expect(rule(narrowest, '.next-stop')).toMatchObject({ 'flex-basis': '100%', 'flex-wrap': 'nowrap' })
    // the give-way (name and chips ellipsize) holds at every size, the portrait first row too
    expect(css).not.toMatch(/@media \(min-width: 900px\), \(max-height: 820px\)/)
    expect(rule(giveWay, '.next-name')['text-overflow']).toBe('ellipsis')
    // the totals take a zero basis on the second row: they never push STOP DONE / the order toggle to a third
    expect(rule(narrowest, '.route-totals')).toMatchObject({ flex: '1 1 0', 'min-width': '0', overflow: 'hidden' })
  })

  it('the portrait header has one height in every state: its first row is one control high, no contract, a stop or START NOT SET', () => {
    expect(rule(narrowest, '.next-stop').height).toBe('var(--control-h)')
    // the second row: 56 px buttons and totals one total high, so neither row changes with what it shows
    expect(rule(narrowest, '.route-totals').height).toBe('var(--total-h)')
  })

  it('portrait totals are never cut mid-number: one total high, a total that does not fit wraps out of view whole (QT, then DISTANCE)', () => {
    const totals = rule(narrowest, '.route-totals')
    expect(totals).toMatchObject({ 'flex-wrap': 'wrap', overflow: 'hidden', height: 'var(--total-h)' })
    expect(parseFloat(totals['--total-h']!)).toBeGreaterThanOrEqual(20 + 2 + 11)
    expect(rule(narrowest, '.route-totals .total').height).toBe('var(--total-h)')
    // the totals' order puts QT last, then DISTANCE: the last ones wrap away first (RouteHeader)
  })

  it('the base .next-stop keeps no declaration the give-way always overrides', () => {
    const base = rule(css, '.next-stop')
    expect(base['flex-wrap']).toBeUndefined()
    expect(base['min-width']).toBeUndefined()
    expect(base.gap).toBeUndefined()
  })

  it('the header never wraps on wide screens and no banner sits in the page flow', () => {
    expect(merged('.route-header')['flex-wrap']).toBe('nowrap')
    expect(css).not.toMatch(/\.route-fixed > \.banner/)
    expect(css).not.toMatch(/\.route-header\.has-log/)
  })
})

describe('touch targets stay 56 px in the compact layouts', () => {
  it('no compact rule sets a height on a touch target', () => {
    for (const block of [short, narrow, narrowest, giveWay, underTabs]) {
      for (const sel of ['.touch-target', '.tab', '.stop-done', '.map-row', '.map-controls button', '.stop-number', '.stop-move', '.stop-contracts .chip', '.elevator-badge']) {
        const r = rule(block, sel)
        expect(r['min-height'], sel).toBeUndefined()
        expect(r.height, sel).toBeUndefined()
      }
    }
  })
})

describe("the zoom-level cards (I4, Polish 1 §6)", () => {
  it("take the stop card's other side, and a long card or list of places scrolls inside it", () => {
    expect(rule(css, ".map-target-anchor[data-side='left']").transform).toMatch(/-100%/)
    expect(rule(css, '.map-target-places')).toMatchObject({ 'overflow-y': 'auto', 'touch-action': 'pan-y' })
    expect(rule(css, '.map-target-card')).toMatchObject({ 'overflow-y': 'auto', 'touch-action': 'pan-y' })
  })

  it('LOADING MAP… covers a canvas still compiling its shaders', () => {
    expect(rule(css, '.map-loading-over')).toMatchObject({ position: 'absolute', inset: '0' })
  })
})

describe('UNDO in the START row (owner, 2026-12-08)', () => {
  it('the side column lost its tools row: no .route-side-tools rule is left', () => {
    expect(css).not.toMatch(/\.route-side-tools/)
  })

  it('SET / CHANGE and UNDO are one no-wrap flex group, 8 px apart, at the right end; UNDO has no type override', () => {
    expect(merged('.start-row-actions')).toMatchObject({ display: 'flex', 'flex-wrap': 'nowrap', gap: '8px', flex: 'none', 'margin-left': 'auto' })
    // the label ellipsizes before the group gives way
    expect(merged('.start-row-line .label')).toMatchObject({ 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' })
    expect(css).not.toMatch(/\.start-row[^{]*\.undo-button/)
  })
})
