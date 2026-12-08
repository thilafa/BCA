import { useMemo, useRef, useState } from 'react'
import type { Command } from '@core/model/commands'
import { commodityCodes } from '@core/model/commodityCodes'
import { finishedContracts } from '@core/model/earnings'
import { qtFor } from '@core/plan/qt'
import { NOTHING_TO_UNDO } from '@shared/protocol'
import { useBca } from '../BcaProvider'
import { Tip } from '../help/Tip'
import { QuickFix } from '../components/QuickFix'
import { ManifestTable } from '../components/manifest/ManifestTable'
import { ContractsView } from '../components/manifest/ContractsView'
import { EarningsSummary } from '../components/manifest/EarningsSummary'
import { FinishedContracts } from '../components/manifest/FinishedContracts'
import { HistoryPanel } from '../components/manifest/HistoryPanel'
import { useNow } from '../components/route/useNow'
import { PickupsView } from '../components/manifest/PickupsView'
import { HoldLoad, RunPanel } from '../components/manifest/SidePanels'
import { HoldShipPicker } from '../components/manifest/HoldShipPicker'
import {
  MANIFEST_VIEWS,
  activeContracts,
  boxesByObjective,
  contractsModel,
  fullyDelivered,
  groupByDestination,
  holdSegments,
  messageOf,
  parseManifestView,
  pickupsModel,
  summarize,
  type ManifestView,
  type ObjectiveRow
} from '../components/manifest/manifestModel'
import { NoticeText } from '../components/manifest/NoticeText'
import { CONFIRMATION_BANNER_MS, ErrorBanner, useAutoHide, useDismissed } from '../components/banners'
import { useRecalcNotice } from '../components/manifest/useRecalcNotice'
import { leftOutCargo, oversizedCargo } from '../components/route/routeModel'

export interface ManifestScreenProps {
  /** opens the SETTINGS screen (used by the NO SHIP SELECTED banner) */
  onOpenSettings: () => void
  /** + CONTRACT: opens the shell's chooser (CAPTURE SCREEN / ENTER BY HAND, spec §7a) */
  onAddContract: () => void
}

const VIEW_KEY = 'bca.manifestView'

/** The view this client used last (localStorage can be unavailable). */
function storedView(): ManifestView {
  try {
    return parseManifestView(localStorage.getItem(VIEW_KEY))
  } catch {
    return parseManifestView(null)
  }
}

export function ManifestScreen({ onOpenSettings, onAddContract }: ManifestScreenProps): React.JSX.Element {
  const { state, plan, locations, send, sendBatch, undo, openContractDetail, status, historyIndex, undoableArchive, historyRun, readNow, read, connected } = useBca()
  const { notice, dismiss, track } = useRecalcNotice(plan)
  const [editing, setEditing] = useState<string | null>(null)
  const [fix, setFix] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** a neutral message, e.g. NOTHING TO UNDO */
  const [info, setInfo] = useState<string | null>(null)
  const [showWarnings, setShowWarnings] = useState(false)
  const [view, setView] = useState<ManifestView>(storedView)
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  // Polish 4: the earnings summary's clock (each minute), and HISTORY
  const now = useNow()
  const [pageOpenedAt] = useState(() => Date.now())
  const [historyOpen, setHistoryOpen] = useState(false)
  const [archiving, setArchiving] = useState(false)
  /** the contract whose CAPTURE is reading now */
  const [capturing, setCapturing] = useState<string | null>(null)
  const readId = useRef<string | null>(null)
  readId.current = read?.id ?? null
  // NOTHING TO UNDO is a confirmation: it goes by itself
  useAutoHide(info !== null, CONFIRMATION_BANNER_MS, () => setInfo(null), info)
  /**
   * the banners of something still pending, each with what it says: DISMISS hides one on this device until that
   * changes (a contract gains objectives, is delivered again after more changes, a ship is chosen…)
   */
  const live: Record<string, string> = {}
  if (state && plan) {
    if (plan.capacity === null) live.noship = 'noship'
    if (plan.unfittable.length > 0) live.unfittable = JSON.stringify(plan.unfittable.map((l) => [l.objectiveId, l.commodity, l.scu]))
    const active = activeContracts(state)
    for (const c of fullyDelivered(active, state)) live[`delivered:${c.id}`] = JSON.stringify(c.objectives.map((o) => [o.id, o.scuTotal, state.delivered[o.id] ?? 0]))
    for (const c of active) if (c.objectives.length === 0) live[`noobj:${c.id}`] = 'no objectives'
  }
  const pending = useDismissed('manifest', live)
  const leftOut = state && plan ? leftOutCargo(plan, state, locationById) : []
  const dismissButton = (key: string): React.JSX.Element => (
    <button type="button" className="touch-target" onClick={() => pending.dismiss(key)}>
      DISMISS
    </button>
  )

  if (!state || !plan) {
    return (
      <section className="panel placeholder" aria-label="MANIFEST">
        <p className="label">WAITING FOR DATA…</p>
      </section>
    )
  }

  const contracts = activeContracts(state)
  // the run's cargo marks: the same badges as on the box tops in the Hold
  const codes = commodityCodes(state)
  const groups = groupByDestination(contracts, plan)
  const summary = summarize(contracts, plan)
  const load = plan.nextStop?.loadAfter ?? 0

  /** sends one user command, showing a rejection's text; resolves true when it was accepted */
  const sendUser = async (cmd: Command): Promise<boolean> => {
    setError(null)
    try {
      const r = await track(() => send(cmd))
      if (!r.ok) setError(r.error ?? 'The server rejected the change')
      return r.ok
    } catch (e) {
      setError(messageOf(e))
      return false
    }
  }

  /** RESTORE / REMOVE on a finished contract; a rejection reads without the batch index (like ARCHIVE RUN) */
  const sendFinished = async (cmd: Command): Promise<void> => {
    setError(null)
    try {
      const r = await track(() => send(cmd))
      if (!r.ok) setError((r.error ?? 'The server rejected the change').replace(/^\d+: /, ''))
    } catch (e) {
      setError(messageOf(e))
    }
  }

  const chooseView = (next: ManifestView): void => {
    setView(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      // the choice then lasts until the screen closes
    }
  }

  /** one pickup's amount as one user batch; resolves to the rejection text, or null when accepted */
  const setLegScu = async (objectiveId: string, legId: string, scu: number): Promise<string | null> => {
    try {
      const r = await track(() => sendBatch([{ type: 'leg.setScu', origin: 'user', objectiveId, legId, scu }]))
      return r.ok ? null : (r.error ?? 'The server rejected the change')
    } catch (e) {
      return messageOf(e)
    }
  }

  const commitScu = async (row: ObjectiveRow, value: number): Promise<void> => {
    const accepted = await sendUser({ type: 'field.edit', origin: 'user', contractId: row.contract.id, objectiveId: row.objective.id, field: 'scuTotal', value })
    if (accepted) setEditing(null)
  }

  /** ARCHIVE RUN; resolves to the rejection text (without the batch index), or null when archived */
  const archiveRun = async (): Promise<string | null> => {
    setArchiving(true)
    try {
      const r = await track(() => send({ type: 'run.archive', origin: 'user' }))
      return r.ok ? null : (r.error ?? 'The server rejected the archive').replace(/^\d+: /, '')
    } catch (e) {
      return messageOf(e)
    } finally {
      setArchiving(false)
    }
  }
  /**
   * CAPTURE on a contract's NO OBJECTIVES PARSED banner: a screen read bound to that contract. A clean result is
   * applied to it (with UNDO), anything else opens its review, and a failed read shows READ FAILED (App); only a
   * refusal that brings no result (another read running, the contract gone) is shown here.
   */
  const capture = async (contractId: string): Promise<void> => {
    const before = readId.current
    setCapturing(contractId)
    setError(null)
    try {
      const ack = await readNow({ contractId, mode: 'apply' })
      if (!ack.ok && readId.current === before) setError(ack.error ?? 'READ FAILED')
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setCapturing(null)
    }
  }
  const openedAt = status?.startedAt ? Date.parse(status.startedAt) : pageOpenedAt
  const dayStart = new Date(now).setHours(0, 0, 0, 0)

  const doUndo = async (): Promise<void> => {
    setError(null)
    setInfo(null)
    try {
      await track(async () => {
        await undo()
        return { ok: true }
      })
    } catch (e) {
      const message = messageOf(e)
      if (message === NOTHING_TO_UNDO) setInfo(message)
      else setError(message)
    }
  }

  return (
    <div className="manifest">
      <div className="manifest-main">
        <EarningsSummary
          state={state}
          index={historyIndex}
          undoableArchive={undoableArchive}
          clock={{ now, openedAt: Number.isNaN(openedAt) ? pageOpenedAt : openedAt, dayStart }}
          qt={status?.qt ? qtFor(status.qt, state.shipName) : null}
          busy={archiving}
          onArchive={archiveRun}
          onUndo={() => void doUndo()}
          onOpenHistory={() => setHistoryOpen(true)}
        />
        {historyOpen && <HistoryPanel index={historyIndex} fetchRun={historyRun} locationById={locationById} onClose={() => setHistoryOpen(false)} />}
        <div className="segmented view-selector" role="group" aria-label="MANIFEST VIEW">
          {MANIFEST_VIEWS.map((v) => (
            <Tip key={v.view} help={v.help} button>
              <button type="button" className="touch-target" aria-pressed={view === v.view} onClick={() => chooseView(v.view)}>
                {v.label}
              </button>
            </Tip>
          ))}
        </div>
        {plan.capacity === null && !pending.isDismissed('noship') && (
          <div className="banner red" role="alert">
            <span>NO SHIP SELECTED</span>
            <button type="button" className="touch-target" onClick={onOpenSettings}>
              OPEN SETTINGS
            </button>
            {dismissButton('noship')}
          </div>
        )}
        {plan.unfittable.length > 0 && !pending.isDismissed('unfittable') && (() => {
          // cargo that fits but the route leaves out says so and why (RRF-R6); boxes larger than the hold are
          // UNFITTABLE. Both at once: a neutral title over one group of each (RVF-R7)
          const oversized = oversizedCargo(plan)
          const oversizedList = (
            <ul>
              {oversized.map((l) => (
                <li key={`${l.objectiveId}|${l.legId ?? ''}`} className="mono">
                  {`${l.commodity} · ${l.oversized} SCU`}
                </li>
              ))}
            </ul>
          )
          const leftOutList = (
            <ul>
              {leftOut.map((x) => (
                <li key={`${x.objectiveId}|${x.legId ?? ''}`} className="mono">
                  {`${x.text} — ${x.reason}`}
                </li>
              ))}
            </ul>
          )
          const both = oversized.length > 0 && leftOut.length > 0
          const title = both ? 'CARGO OUT OF THE ROUTE' : leftOut.length > 0 ? 'CARGO NOT IN ROUTE' : 'UNFITTABLE CARGO'
          return (
            <div className="banner amber" role="alert" aria-label={title}>
              <span>{title}</span>
              {both ? (
                <>
                  <div role="group" aria-label="UNFITTABLE CARGO">
                    <span>UNFITTABLE CARGO — BOXES LARGER THAN THE HOLD</span>
                    {oversizedList}
                  </div>
                  <div role="group" aria-label="CARGO NOT IN ROUTE">
                    <span>CARGO NOT IN ROUTE</span>
                    {leftOutList}
                  </div>
                </>
              ) : leftOut.length > 0 ? (
                leftOutList
              ) : (
                oversizedList
              )}
              {dismissButton('unfittable')}
            </div>
          )
        })()}
        {notice && (
          <div className="banner notice" role="status">
            <span>
              <NoticeText text={notice} />
            </span>
            <button type="button" className="touch-target" aria-label="Dismiss notice" onClick={dismiss}>
              ✕
            </button>
          </div>
        )}
        {info && (
          <div className="banner notice" role="status">
            <span>{info}</span>
            <button type="button" className="touch-target" aria-label="Dismiss" onClick={() => setInfo(null)}>
              ✕
            </button>
          </div>
        )}
        <ErrorBanner text={error} tone="amber" dismissLabel="Dismiss error" onDismiss={() => setError(null)} />
        {state.parseWarnings.length > 0 && (
          <div>
            <div className="warnings-head">
              <button type="button" className="chip amber touch-target" aria-expanded={showWarnings} onClick={() => setShowWarnings((v) => !v)}>
                {state.parseWarnings.length} LOG WARNINGS
              </button>
              <button
                type="button"
                className="primary touch-target"
                aria-label="DISMISS LOG WARNINGS"
                onClick={() => {
                  setShowWarnings(false)
                  void sendUser({ type: 'parse.warnings.dismiss', origin: 'user' })
                }}
              >
                DISMISS
              </button>
            </div>
            {showWarnings && (
              <ul className="warnings mono">
                {state.parseWarnings.map((w, i) => (
                  <li key={`${i}:${w.at}`}>{w.line}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {fullyDelivered(contracts, state)
          .filter((c) => !pending.isDismissed(`delivered:${c.id}`))
          .map((c) => (
            <div key={c.id} className="banner notice" role="group" aria-label={`${c.title} · ALL DELIVERED`}>
              <span>
                <span className="mono">{c.title}</span> · ALL DELIVERED · MARK COMPLETE?
              </span>
              <button type="button" className="primary touch-target" onClick={() => void sendUser({ type: 'contract.ended', origin: 'user', id: c.id, status: 'completed' })}>
                MARK COMPLETE
              </button>
              {dismissButton(`delivered:${c.id}`)}
            </div>
          ))}
        {contracts
          .filter((c) => c.objectives.length === 0 && !pending.isDismissed(`noobj:${c.id}`))
          .map((c) => (
            <div key={c.id} className="banner amber" role="group" aria-label={`${c.title} · NO OBJECTIVES PARSED`}>
              <span>
                NO OBJECTIVES PARSED · <span className="mono">{c.title}</span>
              </span>
              <Tip help="manifest.capture" button>
                <button type="button" className="primary touch-target" disabled={capturing !== null || !connected} onClick={() => void capture(c.id)}>
                  {capturing === c.id ? 'READING…' : 'CAPTURE'}
                </button>
              </Tip>
              <button type="button" className="touch-target" onClick={() => setFix(c.id)}>
                FIX
              </button>
              {dismissButton(`noobj:${c.id}`)}
            </div>
          ))}
        {contracts.length === 0 && <p className="label">NO ACTIVE CONTRACTS · ADD ONE WITH + CONTRACT</p>}
        {view === 'contracts' && <ContractsView cards={contractsModel(state, plan, locationById)} codes={codes} onEdit={openContractDetail} onSetLegScu={setLegScu} />}
        {view === 'pickups' && <PickupsView groups={pickupsModel(state, plan, locationById)} codes={codes} />}
        {view === 'dropoffs' && (
          <ManifestTable
            groups={groups}
            state={state}
            locations={locationById}
            boxes={boxesByObjective(plan)}
            codes={codes}
            editing={editing}
            onEditScu={setEditing}
            onCommitScu={(row, v) => void commitScu(row, v)}
            onOpenFix={setFix}
            onOpenDetail={openContractDetail}
          />
        )}
        <FinishedContracts
          contracts={finishedContracts(state)}
          onOpen={openContractDetail}
          onRestore={(id) => sendFinished({ type: 'contract.restore', origin: 'user', id })}
          onRemove={(id) => sendFinished({ type: 'contract.remove', origin: 'user', id })}
        />
      </div>

      <aside className="manifest-side">
        {plan.capacity !== null && (
          <HoldLoad
            load={load}
            capacity={plan.capacity}
            segments={holdSegments(state, plan)}
            locations={locationById}
            range={plan.nextStop?.loadRange}
            mayNotFit={plan.nextStop?.mayNotFit ?? false}
            ship={<HoldShipPicker />}
          />
        )}
        <RunPanel summary={summary} next={plan.nextStop} locations={locationById} />
      </aside>

      <footer className="bottom-bar">
        <button type="button" className="primary touch-target" onClick={onAddContract}>
          + CONTRACT
        </button>
        <button type="button" className="touch-target" onClick={() => void doUndo()}>
          UNDO
        </button>
      </footer>

      {fix && <QuickFix contractId={fix} track={track} onClose={() => setFix(null)} />}
    </div>
  )
}
