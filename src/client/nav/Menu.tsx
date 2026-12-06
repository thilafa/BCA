import { useEffect, useRef } from 'react'
import { useFullscreen } from '../components/fullscreen'
import { ConnectionChip, LogChip, OffGridChip, ShipChip, StateChip, TelemetryChip, WarningChips, type StatusSnapshot } from '../components/StatusChips'
import { UpdateChip } from '../components/UpdateChip'
import { ESC_CLAIM_SELECTOR } from './escClaim'
import { MODULES, type HudContext, type ViewId } from './nav'
import './nav.css'

export interface MenuProps {
  open: boolean
  onClose: () => void
  current: ViewId
  /** the HUD's pinned context; null until one is picked (SHIP) */
  hudContext: HudContext | null
  /** what the status chips show */
  status: StatusSnapshot
  /** go to a view; a HUD entry also pins its context */
  onGo: (v: ViewId, hudContext?: HudContext) => void
  /** "?": the getting-started guide */
  onGuide: () => void
  /** the ship chip: Settings at the SHIP section */
  onShip: () => void
}

/** elements matching `selector` outside the menu's own drawer */
function outsideMenu(selector: string): boolean {
  return Array.from(document.querySelectorAll(selector)).some((el) => !el.closest('.bca-menu'))
}

/**
 * a modal dialog outside the menu, i.e. one opened over it (the guide, the notices); side panels that are
 * role="dialog" but not modal (HOLD's drawers, contract detail, STOP DONE…) sit under the drawer and do not count
 */
function modalOverMenu(): boolean {
  if (outsideMenu('[aria-modal="true"]')) return true
  return Array.from(document.querySelectorAll('dialog[open]')).some((el) => {
    if (el.closest('.bca-menu')) return false
    try {
      return el.matches(':modal')
    } catch {
      return false // no :modal support: a <dialog> opened without showModal() counts as non-modal
    }
  })
}

/** a field the Esc may be cancelling an edit in */
function editable(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null
}

/**
 * Esc opens and closes the menu (spec §6).
 *
 * Open, the menu is the top layer: its Esc closes it and is stopped at the window's capture phase, so the view under
 * the drawer (a HOLD pin or move, a map card, a tip, a non-modal side panel) never sees it. Only a modal dialog
 * opened over the menu (aria-modal, or a modal <dialog>), or a field being edited, keeps that Esc.
 *
 * Closed, the Esc belongs to what is open on screen: a dialog, anything marked `data-esc-claim` (useEscClaim), or a
 * field being edited. That is decided before any handler runs (capture), since the owner's own Esc handler may
 * already have removed it by the time the key bubbles up. An Esc used up (preventDefault) and a held key's repeats
 * are left alone too.
 */
export function useMenuHotkey(open: boolean, setOpen: (open: boolean) => void): void {
  useEffect(() => {
    let claimedAtStart = false
    const capture = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      if (open) {
        if (editable(e.target) || modalOverMenu()) return
        e.preventDefault()
        e.stopImmediatePropagation()
        if (!e.repeat) setOpen(false)
        return
      }
      claimedAtStart = editable(e.target) || outsideMenu(ESC_CLAIM_SELECTOR)
    }
    const bubble = (e: KeyboardEvent): void => {
      if (open || e.key !== 'Escape' || e.repeat || e.defaultPrevented || claimedAtStart) return
      setOpen(true)
    }
    window.addEventListener('keydown', capture, true)
    window.addEventListener('keydown', bubble)
    return () => {
      window.removeEventListener('keydown', capture, true)
      window.removeEventListener('keydown', bubble)
    }
  }, [open, setOpen])
}

/** what Tab can reach inside the drawer */
const TABBABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Tab and Shift+Tab stay inside the open drawer (aria-modal): past the last control back to the first, and back */
function trapTab(e: React.KeyboardEvent<HTMLElement>): void {
  if (e.key !== 'Tab') return
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(TABBABLE))
  const first = items[0]
  const last = items.at(-1)
  if (!first || !last) return
  if (e.shiftKey && (document.activeElement === first || !e.currentTarget.contains(document.activeElement))) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
}

const X_ICON = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
)

const HOME_ICON = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 11l9-7 9 7M5 10v10h14V10" />
  </svg>
)

/** the BCA menu: a drawer from the left over the view, in the order of spec §7 */
export function Menu({ open, onClose, current, hudContext, status, onGo, onGuide, onShip }: MenuProps): React.JSX.Element | null {
  const fullscreen = useFullscreen()
  const closeBtn = useRef<HTMLButtonElement>(null)
  // the drawer takes the focus on open; on close it goes back to the BCA key, unless what the menu opened took it.
  // No focus ring on the × until a key moves the focus (the approved mockup opens without one; Chrome would draw it
  // after a tap on the key, since this focus comes from a script)
  useEffect(() => {
    if (!open) return
    closeBtn.current?.focus({ focusVisible: false })
    return () => {
      const at = document.activeElement
      if (at === null || at === document.body || !at.isConnected) document.querySelector<HTMLElement>('.bca-key')?.focus()
    }
  }, [open])
  if (!open) return null
  const pinned = hudContext ?? 'ship'
  const isCurrent = (v: { id: ViewId; hudContext?: HudContext }): boolean => v.id === current && (v.hudContext === undefined || v.hudContext === pinned)
  const go = (v: ViewId, ctx?: HudContext): void => {
    onGo(v, ctx)
    onClose()
  }
  const foot = (v: ViewId, label: string): React.JSX.Element => (
    <button type="button" className="bca-menu-foot-btn" aria-current={current === v ? 'page' : undefined} onClick={() => go(v)}>
      {label}
    </button>
  )
  return (
    <div className="bca-menu">
      <aside className="bca-menu-drawer" role="dialog" aria-modal="true" aria-label="BCA menu" onKeyDown={trapTab}>
        <div className="bca-menu-head" data-menu-part="head">
          <button ref={closeBtn} type="button" className="bca-menu-close" aria-label="Close the menu" onClick={onClose}>
            {X_ICON}
          </button>
          <span className="bca-menu-word">BCA</span>
        </div>
        <div className="bca-menu-chips" role="group" aria-label="Status" data-menu-part="chips">
          <ConnectionChip connected={status.connected} />
          <LogChip log={status.log} />
          <TelemetryChip telemetry={status.telemetry} label="TELEMETRY" />
          <ShipChip
            ship={status.ship}
            onShip={() => {
              onShip()
              onClose()
            }}
          />
          {status.update && <UpdateChip update={status.update} />}
          <OffGridChip offGrid={status.offGrid} />
          <StateChip stateError={status.stateError} />
          <WarningChips warnings={status.warnings} />
        </div>
        <button type="button" className="bca-menu-home" data-menu-part="home" aria-current={current === 'home' ? 'page' : undefined} onClick={() => go('home')}>
          {HOME_ICON} HOME
        </button>
        {MODULES.map((m) => {
          const lit = m.views.some(isCurrent)
          return (
            <div key={m.id} className="bca-menu-module" data-menu-part={`module:${m.id}`}>
              <div className={`bca-menu-module-label${lit ? ' lit' : ''}`}>{m.label}</div>
              {m.views.map((v) => {
                const here = isCurrent(v)
                return (
                  <button
                    key={v.label}
                    type="button"
                    className={`bca-menu-item${here ? ' lit' : ''}`}
                    aria-current={here ? 'page' : undefined}
                    onClick={() => go(v.id, v.hudContext)}
                  >
                    {v.label}
                  </button>
                )
              })}
            </div>
          )
        })}
        <div className="bca-menu-spacer" />
        <div className="bca-menu-foot" data-menu-part="foot">
          {foot('connections', 'CONNECTIONS')}
          {foot('settings', 'SETTINGS')}
          {fullscreen.available && (
            <button type="button" className="bca-menu-square" aria-label={fullscreen.active ? 'EXIT FULL SCREEN' : 'FULL SCREEN'} onClick={fullscreen.toggle}>
              ⛶
            </button>
          )}
          <button
            type="button"
            className="bca-menu-square"
            aria-label="Getting started"
            onClick={() => {
              onGuide()
              onClose()
            }}
          >
            ?
          </button>
        </div>
      </aside>
      <button type="button" className="bca-menu-backdrop" aria-label="Close the menu" onClick={onClose} />
    </div>
  )
}
