import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Command } from '@core/model/commands'
import type { ArchivedRun } from '@core/model/types'
import type { PlanDiff } from '@core/plan/diff'
import type { PlanView } from '@core/plan/buildPlan'
import type { ReadResult, ReadTarget } from '@core/reader/types'
import type { CameraDirection } from '@shared/camera'
import type { OverlayRuntime, SettingsPatch } from '@shared/protocol'
import { BcaConnection, type AckResult, type ConnectionSnapshot, type ReadAck } from './connection'

export interface BcaApi extends ConnectionSnapshot {
  send(cmd: Command): Promise<AckResult>
  /** `readId`: the batch applies that screen read (once, on any client); `auto`: BCA applies it on its own, not a tap */
  sendBatch(cmds: Command[], readId?: string, opts?: { auto?: boolean }): Promise<AckResult>
  preview(cmds: Command[]): Promise<{ plan: PlanView; diff: PlanDiff }>
  /** one archived run in full, for HISTORY (Polish 4); null when there is no such run */
  historyRun(id: string): Promise<ArchivedRun | null>
  /** `readId`: revert only the apply of that read (the auto-add banner's UNDO) */
  undo(readId?: string): Promise<void>
  updateSettings(patch: SettingsPatch): Promise<void>
  resync(): Promise<void>
  /** SCAN: captures and reads the contract on the PC; the result joins `reads`. `target`: CAPTURE for one contract, whose read also comes back with the ack (a `fill` one only so) */
  readNow(target?: ReadTarget): Promise<ReadAck>
  /** stores a freight read's tile as a template of `size` (the freight review's size choice) */
  teachFreight(readId: string, tile: number, size: number): Promise<void>
  /** forgets the taught box sizes of one size, or all (null); this PC only */
  forgetFreight(size: number | null): Promise<void>
  /** REPORT READ: keeps the capture of read `readId` (never pruned) with a report naming `contractId`; any paired device */
  reportRead(readId: string, contractId: string): Promise<AckResult>
  /** opens the captures folder in the file manager; only the PC running BCA may */
  openCapturesFolder(): Promise<AckResult>
  /** FIX: allows the LAN port through Windows Firewall; only the PC running BCA may */
  fixFirewall(): Promise<AckResult>
  /** restarts BCA into the downloaded update; only the PC running BCA may */
  installUpdate(): Promise<AckResult>
  /** checks for an update now (Settings › About); only the PC running BCA may */
  checkForUpdate(): Promise<AckResult>
  capturePreview(): Promise<string>
  /** turns the shared hold camera; every screen follows */
  setCamera(d: CameraDirection): Promise<AckResult>
  /** drops the held stop on every screen */
  releaseHeld(): Promise<AckResult>
  /** switches the overlay between playing and editing; only the PC running BCA may */
  overlayMode(mode: OverlayRuntime['mode']): Promise<AckResult>
  /** steps the overlay's hold by one, as the previous / next hotkeys do; only the PC running BCA may */
  overlayStep(delta: 1 | -1): Promise<AckResult>
  /** drops a read from this client's queue: the one on show, or the read `id` */
  dismissRead(id?: string): void
  /** puts a waiting read on show */
  showRead(id: string): void
  /** shows an undone read again on this client, to review it */
  restoreRead(read: ReadResult): void
  /** the contract whose detail panel is open, if any */
  contractDetailId: string | null
  /** opens the contract detail panel (from a manifest row, route stop card, hold list or a map) */
  openContractDetail(contractId: string): void
  closeContractDetail(): void
}

interface ContractDetailState {
  id: string | null
  open(contractId: string): void
  close(): void
}

type ConnectionActions = Omit<BcaApi, keyof ConnectionSnapshot | 'contractDetailId' | 'openContractDetail' | 'closeContractDetail'>

const ConnectionContext = createContext<BcaConnection | null>(null)
const ContractDetailContext = createContext<ContractDetailState | null>(null)

export function BcaProvider({ children, connection }: { children: ReactNode; connection?: BcaConnection }): React.JSX.Element {
  const conn = useMemo(() => connection ?? new BcaConnection(), [connection])
  useEffect(() => {
    conn.connect()
    return () => conn.dispose()
  }, [conn])
  const [detailId, setDetailId] = useState<string | null>(null)
  const open = useCallback((id: string) => setDetailId(id), [])
  const close = useCallback(() => setDetailId(null), [])
  const detail = useMemo(() => ({ id: detailId, open, close }), [detailId, open, close])
  return (
    <ConnectionContext.Provider value={conn}>
      <ContractDetailContext.Provider value={detail}>{children}</ContractDetailContext.Provider>
    </ConnectionContext.Provider>
  )
}

export function useBca(): BcaApi {
  const conn = useContext(ConnectionContext)
  const detail = useContext(ContractDetailContext)
  if (!conn || !detail) throw new Error('useBca must be used inside <BcaProvider>')
  const snap = useSyncExternalStore(conn.subscribe, conn.getSnapshot)
  const actions = useMemo<ConnectionActions>(
    () => ({
      send: (cmd) => conn.send(cmd),
      sendBatch: (cmds, readId, opts) => conn.sendBatch(cmds, readId, opts),
      preview: (cmds) => conn.preview(cmds),
      historyRun: (id) => conn.historyRun(id),
      undo: (readId) => conn.undo(readId),
      updateSettings: (patch) => conn.updateSettings(patch),
      resync: () => conn.resync(),
      readNow: (target) => conn.readNow(target),
      teachFreight: (readId, tile, size) => conn.teachFreight(readId, tile, size),
      forgetFreight: (size) => conn.forgetFreight(size),
      reportRead: (readId, contractId) => conn.reportRead(readId, contractId),
      openCapturesFolder: () => conn.openCapturesFolder(),
      fixFirewall: () => conn.fixFirewall(),
      installUpdate: () => conn.installUpdate(),
      checkForUpdate: () => conn.checkForUpdate(),
      capturePreview: () => conn.capturePreview(),
      setCamera: (d) => conn.setCamera(d),
      releaseHeld: () => conn.releaseHeld(),
      overlayMode: (mode) => conn.overlayMode(mode),
      overlayStep: (delta) => conn.overlayStep(delta),
      dismissRead: (id) => conn.dismissRead(id),
      showRead: (id) => conn.showRead(id),
      restoreRead: (read) => conn.restoreRead(read)
    }),
    [conn]
  )
  const { id: contractDetailId, open, close } = detail
  return useMemo(
    () => ({ ...snap, ...actions, contractDetailId, openContractDetail: open, closeContractDetail: close }),
    [snap, actions, contractDetailId, open, close]
  )
}
