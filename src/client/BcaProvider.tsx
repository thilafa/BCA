import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import type { Command } from '@core/model/commands'
import type { PlanDiff } from '@core/plan/diff'
import type { PlanView } from '@core/plan/buildPlan'
import type { SettingsPatch } from '@shared/protocol'
import { BcaConnection, type AckResult, type ConnectionSnapshot } from './connection'

export interface BcaApi extends ConnectionSnapshot {
  send(cmd: Command): Promise<AckResult>
  /** `readId`: the batch applies that screen read (once, on any client) */
  sendBatch(cmds: Command[], readId?: string): Promise<AckResult>
  preview(cmds: Command[]): Promise<{ plan: PlanView; diff: PlanDiff }>
  undo(): Promise<void>
  updateSettings(patch: SettingsPatch): Promise<void>
  resync(): Promise<void>
  /** SCAN: captures and reads the contract on the PC; the result arrives as `read` */
  readNow(): Promise<AckResult>
  capturePreview(): Promise<string>
  dismissRead(): void
}

const ConnectionContext = createContext<BcaConnection | null>(null)

export function BcaProvider({ children, connection }: { children: ReactNode; connection?: BcaConnection }): React.JSX.Element {
  const conn = useMemo(() => connection ?? new BcaConnection(), [connection])
  useEffect(() => {
    conn.connect()
    return () => conn.dispose()
  }, [conn])
  return <ConnectionContext.Provider value={conn}>{children}</ConnectionContext.Provider>
}

export function useBca(): BcaApi {
  const conn = useContext(ConnectionContext)
  if (!conn) throw new Error('useBca must be used inside <BcaProvider>')
  const snap = useSyncExternalStore(conn.subscribe, conn.getSnapshot)
  const actions = useMemo<Omit<BcaApi, keyof ConnectionSnapshot>>(
    () => ({
      send: (cmd) => conn.send(cmd),
      sendBatch: (cmds, readId) => conn.sendBatch(cmds, readId),
      preview: (cmds) => conn.preview(cmds),
      undo: () => conn.undo(),
      updateSettings: (patch) => conn.updateSettings(patch),
      resync: () => conn.resync(),
      readNow: () => conn.readNow(),
      capturePreview: () => conn.capturePreview(),
      dismissRead: () => conn.dismissRead()
    }),
    [conn]
  )
  return useMemo(() => ({ ...snap, ...actions }), [snap, actions])
}
