// The top tabs behave like real tabs: selecting one never moves or resizes any of them. jsdom does no
// layout, so the box of every tab is compared through the styles that size it, active or not, and the
// label reserves the width of its active (bold) form.
import { render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'
import css from '../../src/client/theme.css?raw'
import { TopBand, type ScreenId } from '../../src/client/components/TopBand'

const LABELS = ['MANIFEST', 'ROUTE', 'HOLD', 'SETTINGS']
/**
 * the computed styles that give a tab its width or height (jsdom does not resolve border shorthands into
 * widths, so the borders are checked on the rules themselves below)
 */
const BOX = ['padding-left', 'padding-right', 'padding-top', 'padding-bottom', 'font-size', 'letter-spacing', 'min-width', 'min-height', 'width']

let style: HTMLStyleElement
beforeAll(() => {
  style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
})

const boxOf = (el: Element): Record<string, string> => Object.fromEntries(BOX.map((p) => [p, getComputedStyle(el).getPropertyValue(p)]))
const tab = (label: string): HTMLElement => screen.getByRole('button', { name: label })

/** the declarations of `selector { … }` in the base rules */
function rule(selector: string): Record<string, string> {
  const re = new RegExp(`(?:^|[},]|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&')}\\s*\\{([^}]*)\\}`)
  const body = re.exec(css)?.[1] ?? ''
  const out: Record<string, string> = {}
  for (const decl of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const [prop, ...value] = decl.split(':')
    if (prop && value.length > 0) out[prop.trim()] = value.join(':').trim()
  }
  return out
}

describe('top tabs keep their boxes across selections', () => {
  it('every tab has the same box-sizing styles whichever one is selected', () => {
    const boxes = (active: ScreenId) => {
      const { unmount } = render(<TopBand active={active} log={null} ship={null} />)
      const out = LABELS.map((l) => boxOf(tab(l)))
      unmount()
      return out
    }
    const reference = boxes('manifest')
    for (const active of ['route', 'hold', 'settings'] as ScreenId[]) expect(boxes(active)).toEqual(reference)
    // the active tab's box equals an inactive one's
    expect(reference[0]).toEqual(reference[1])
  })

  it('the selected tab changes only its colours (its bold weight fits the reserved width)', () => {
    const active = rule(".tab[aria-current='page']")
    expect(Object.keys(active).sort()).toEqual(['border-bottom-color', 'color', 'font-weight'])
    expect(active['border-bottom-color']).toBe('var(--cyan)')
    // the underline's room is there on every tab, coloured only on the selected one
    expect(rule('.tab')['border-bottom-width']).toBe('3px')
  })

  it("each label reserves its bold width: a hidden bold copy of the label shares the label's cell", () => {
    render(<TopBand active="route" log={null} ship={null} />)
    for (const label of LABELS) {
      const t = tab(label)
      // one visible copy of the text (the reserved one is CSS content, not a DOM node)
      expect(t.textContent).toBe(label)
      expect(t.querySelector('.tab-label')?.getAttribute('data-label')).toBe(label)
    }
    expect(rule('.tab-label')).toMatchObject({ display: 'inline-grid' })
    const sizer = rule('.tab-label::after')
    expect(sizer).toMatchObject({ content: 'attr(data-label)', 'grid-area': '1 / 1', visibility: 'hidden' })
    expect(sizer['font-weight']).toBe(rule(".tab[aria-current='page']")['font-weight'])
  })

  it('no media query (tablet widths, short screens) restyles the selected tab', () => {
    const queries = [...css.matchAll(/@media[^{]*\{/g)].length
    expect(queries).toBeGreaterThan(0)
    expect(css.match(/aria-current='page'\]/g)).toHaveLength(1)
  })
})
