import { useCallback, useEffect, useRef, useState } from 'react'
import type { Ship } from '@core/data/reference'
import { DEFAULT_COSTS, type CostSettings } from '@core/plan/travel'
import { CA_EXPIRES_SOON_NOTICE, CA_REPLACED_NOTICE, CHANGE_ON_PC, CODE_CHANGED_NOTICE, CODE_ON_PC, LAN_HTTPS_LOCAL_ONLY, WORKSPACE_LOCAL_ONLY, type KeyProvider, type OverlayAction, type KeySource, type LogConfirmMode, type PublicSettings, type ReaderProvider, type SettingsPatch } from '@shared/protocol'
import { useBca } from '../BcaProvider'
import type { StatusMsg } from '../connection'
import { selectOnFocusProps } from '../components/selectOnFocus'
import { Stepper } from '../components/Stepper'
import { AboutSection } from '../components/AboutSection'
import { PathText } from '../components/PathText'
import { comboOf } from '../components/hotkeyCombo'
import { holoFor, useHoloCalibration } from '../components/hold/holoClient'
import { messageOf } from '../components/manifest/manifestModel'
import { useIncrementalList } from '../components/useIncrementalList'
import { ShipLine, filterShips } from '../components/ShipLine'
import { InlineError, useAction } from '../components/useAction'
import { Tip } from '../help/Tip'
import type { HelpId } from '../help/helpText'
import type { SettingsSection } from '../guide/guideModel'
import type { ActionLogEntry, FlightSkin, LogFlightState, PassphraseView } from '@shared/telemetry'
import { telemetryStateText } from '../flight/statusText'
import { useLayout, writeLayout, type FlightLayout } from '../flight/mfdPrefs'
import { readLocalSound, writeLocalSound } from '../flight/sound'

const LOG_CONFIRM_LABELS: { id: LogConfirmMode; label: string }[] = [
  { id: 'ask', label: 'ASK' },
  { id: 'automatic', label: 'AUTOMATIC' }
]

function LogSection({ settings, status }: { settings: PublicSettings; status: StatusMsg | null }): React.JSX.Element {
  const { updateSettings, resync, local } = useBca()
  const { error, busy, run } = useAction()
  const [manual, setManual] = useState(settings.logPath ?? '')
  // follow the saved path when it changes (e.g. from another client or after choosing an install)
  useEffect(() => setManual(settings.logPath ?? ''), [settings.logPath])
  const log = status?.log
  const installs = status?.installs ?? []
  const update = (patch: SettingsPatch): Promise<void> => run(() => updateSettings(patch))

  return (
    <section className="panel settings-section" aria-label="LOG">
      <h2 className="label">
        <Tip help="log.section">
          <span>LOG</span>
        </Tip>
      </h2>
      <p role="status" className={`log-status${log?.connected ? '' : ' red-text'}`}>
        <span className="log-state">{log?.connected ? 'CONNECTED' : 'NOT CONNECTED'}</span>
        {log?.path && (
          <>
            <span className="path-sep"> · </span>
            <PathText path={log.path} />
          </>
        )}
        {log?.error && <span> · {log.error}</span>}
      </p>
      <h3 className="label">
        <Tip help="log.installs">
          <span>DETECTED INSTALLS</span>
        </Tip>
      </h3>
      {installs.length === 0 ? (
        <p className="label amber">NO INSTALLS DETECTED</p>
      ) : (
        <ul className="picker-list">
          {installs.map((i) => (
            <li key={i.channel}>
              <button
                type="button"
                className="touch-target install-row"
                disabled={!local || busy}
                aria-pressed={settings.logPath === null && settings.channel === i.channel}
                onClick={() => void update({ logPath: null, channel: i.channel })}
              >
                <span className="install-channel">{i.channel}</span>
                <span className="path-sep"> · </span>
                <PathText path={i.logPath} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <h3 className="label">
        <Tip help="log.manualPath">
          <span>MANUAL PATH{settings.logPath !== null && ' · IN USE'}</span>
        </Tip>
      </h3>
      <div className="settings-row">
        <input
          className="field-input mono"
          type="text"
          aria-label="Manual log path"
          placeholder="C:\…\StarCitizen\LIVE\Game.log"
          disabled={!local}
          value={manual}
          {...selectOnFocusProps}
          onChange={(e) => setManual(e.target.value)}
        />
        <button type="button" className="touch-target" disabled={!local || busy || manual.trim() === ''} onClick={() => void update({ logPath: manual.trim() })}>
          USE PATH
        </button>
      </div>
      {/* which file this PC opens is decided on this PC */}
      {!local && <p className="label">{CHANGE_ON_PC}</p>}
      <Tip help="log.resync" button block>
        <button type="button" className="touch-target primary" disabled={busy} onClick={() => void run(resync)}>
          RESYNC LOG
        </button>
      </Tip>
      {/* a play preference, not this PC's: a tablet may change it too */}
      <h3 className="label">
        <Tip help="log.confirm">
          <span>CONFIRM STOPS FROM THE GAME LOG</span>
        </Tip>
      </h3>
      <div className="segmented" role="group" aria-label="Confirm stops from the game log">
        {LOG_CONFIRM_LABELS.map((m) => (
          <button key={m.id} type="button" className="touch-target" aria-pressed={settings.logConfirm === m.id} disabled={busy} onClick={() => void update({ logConfirm: m.id })}>
            {m.label}
          </button>
        ))}
      </div>
      <p className="label">{settings.logConfirm === 'automatic' ? 'A PART THE GAME LOG REPORTS DONE IS CONFIRMED ON ITS OWN · UNDO REVERTS IT' : 'THE STOP CARD ASKS BEFORE ANYTHING CHANGES'}</p>
      <InlineError text={error} />
    </section>
  )
}

function ShipSection({ ships, shipName, focus, onCalibrateHologram }: { ships: Ship[]; shipName: string | null; focus: number; onCalibrateHologram?: () => void }): React.JSX.Element {
  const { send, local } = useBca()
  // the hologram tool is this PC's alone: a LAN device never even asks for the calibration
  const { calibration } = useHoloCalibration(local)
  // every ship with a model: a calibrated one, or one whose hologram is estimated (the tool starts from the estimate)
  const calibrated = local && holoFor(calibration, shipName) !== null
  const { error, busy, run } = useAction()
  const [query, setQuery] = useState('')
  const { visible, listRef, sentinel } = useIncrementalList(filterShips(query, ships), { resetKey: query })
  const selected = ships.find((s) => s.name === shipName) ?? null
  const sectionRef = useRef<HTMLElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  // the top band's ship chip: this section comes into view with its search focused
  useEffect(() => {
    if (focus === 0) return
    sectionRef.current?.scrollIntoView?.({ block: 'start' })
    searchRef.current?.focus()
  }, [focus])

  return (
    <section className="panel settings-section" aria-label="SHIP" ref={sectionRef}>
      <h2 className="label">
        <Tip help="ship.section">
          <span>SHIP</span>
        </Tip>
      </h2>
      <div className={`picker-value ${selected ? 'matched' : 'amber'}`}>
        {selected ? <ShipLine ship={selected} tips /> : <span>NO SHIP SELECTED</span>}
      </div>
      {calibrated && (
        <Tip help="ship.calibrateHologram" button block>
          <button type="button" className="touch-target" onClick={() => onCalibrateHologram?.()}>
            CALIBRATE HOLOGRAM
          </button>
        </Tip>
      )}
      <input
        ref={searchRef}
        className="field-input"
        type="search"
        placeholder="Search ship name"
        aria-label="Search ships"
        value={query}
        {...selectOnFocusProps}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="picker-list" ref={listRef}>
        {visible.map((s) => (
          <li key={s.name}>
            <button
              type="button"
              className="touch-target"
              disabled={busy}
              aria-pressed={s.name === shipName}
              onClick={() => void run(() => send({ type: 'ship.select', origin: 'user', name: s.name }), 'The server rejected the ship')}
            >
              <ShipLine ship={s} />
            </button>
          </li>
        ))}
        {sentinel}
      </ul>
      <InlineError text={error} />
    </section>
  )
}

const GM_COSTS: { key: keyof CostSettings; label: string; help: HelpId }[] = [
  { key: 'stopCostGm', label: 'Stop cost (Gm)', help: 'costs.stopCost' },
  { key: 'cityExtraGm', label: 'City extra (Gm)', help: 'costs.cityExtra' },
  { key: 'noElevatorExtraGm', label: 'No-elevator extra (Gm)', help: 'costs.noElevator' },
  { key: 'gateHopGm', label: 'Gate hop (Gm)', help: 'costs.gateHop' }
]
const PCT_COSTS: { key: keyof CostSettings; label: string; help: HelpId }[] = [
  { key: 'nearFullPct', label: 'Near-full %', help: 'costs.nearFull' },
  { key: 'nearEmptyPct', label: 'Near-empty %', help: 'costs.nearEmpty' }
]

function CostsSection({ costs }: { costs: CostSettings }): React.JSX.Element {
  const { updateSettings } = useBca()
  const { error, busy, run } = useAction()
  const commit = (next: CostSettings): Promise<void> => run(() => updateSettings({ costs: next }))

  return (
    <section className="panel settings-section" aria-label="ROUTE COSTS">
      <h2 className="label">
        <Tip help="costs.section">
          <span>ROUTE COSTS</span>
        </Tip>
      </h2>
      {GM_COSTS.map(({ key, label, help }) => (
        <div key={key} className="cost-row">
          <span className="label">
            <Tip help={help}>
              <span>{label}</span>
            </Tip>
          </span>
          <Stepper label={label} value={costs[key]} min={0} max={1000} step={5} amberWhenEdited onCommit={(v) => void commit({ ...costs, [key]: v })} />
        </div>
      ))}
      {PCT_COSTS.map(({ key, label, help }) => (
        <div key={key} className="cost-row">
          <span className="label">
            <Tip help={help}>
              <span>{label}</span>
            </Tip>
          </span>
          <Stepper
            label={label}
            value={Math.round(costs[key] * 100)}
            min={0}
            max={100}
            step={5}
            amberWhenEdited
            onCommit={(v) => void commit({ ...costs, [key]: v / 100 })}
          />
        </div>
      ))}
      <Tip help="costs.reset" button block>
        <button type="button" className="touch-target" disabled={busy} onClick={() => void commit({ ...DEFAULT_COSTS })}>
          RESET DEFAULTS
        </button>
      </Tip>
      <InlineError text={error} />
    </section>
  )
}

/** The pairing code as the PC shows it: `482 913`. */
export const formatCode = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`

/** A local clock time as `14:32`. */
const clockTime = (iso: string): string => {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** After many wrong codes: the code changed (or changed only in memory, and why), and until when no device can pair. */
function CodeRotationNotice({ rotation }: { rotation: NonNullable<StatusMsg['codeRotation']> }): React.JSX.Element {
  return (
    <>
      <p className="label amber">{rotation.notSaved ? `PAIRING CODE CHANGED — NOT SAVED: ${rotation.notSaved}` : CODE_CHANGED_NOTICE}</p>
      {Date.parse(rotation.cooldownUntil) > Date.now() && <p className="label amber">{`NO NEW DEVICE CAN PAIR UNTIL ${clockTime(rotation.cooldownUntil)}`}</p>}
    </>
  )
}

/** Turning LAN on or off (or UNPAIR ALL DEVICES) restarts the server, which drops this connection before the ack arrives. */
const isExpectedReconnect = (message: string): boolean => message === 'disconnected'

/** The port tablets connect to; this PC only. Rebinding drops every connection: this PC's window follows the new port. */
function PortRow({ port }: { port: number }): React.JSX.Element {
  const { updateSettings, local } = useBca()
  const { error, busy, run } = useAction(isExpectedReconnect)
  const [text, setText] = useState(String(port))
  useEffect(() => setText(String(port)), [port])
  const value = /^\d{1,5}$/.test(text.trim()) ? Number(text.trim()) : NaN
  const valid = value >= 1 && value <= 65535
  return (
    <>
      <h3 className="label">
        <Tip help="lan.port">
          <span>PORT</span>
        </Tip>
      </h3>
      <div className="settings-row">
        <input className="field-input mono" type="text" inputMode="numeric" aria-label="LAN port" disabled={!local} value={text} {...selectOnFocusProps} onChange={(e) => setText(e.target.value)} />
        <button type="button" className="touch-target" aria-label="SET LAN PORT" disabled={!local || busy || !valid || value === port} onClick={() => void run(() => updateSettings({ lanPort: value }))}>
          SET
        </button>
      </div>
      {!local && <p className="label">{CHANGE_ON_PC}</p>}
      <InlineError text={error} />
    </>
  )
}

function LanSection({ enabled, httpsOn, port, status }: { enabled: boolean; httpsOn: boolean; port: number; status: StatusMsg | null }): React.JSX.Element {
  const { updateSettings, fixFirewall, local } = useBca()
  const { error, busy, run } = useAction(isExpectedReconnect)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!enabled) setShown(false)
  }, [enabled])
  const url = status?.lanUrl ?? null
  const qr = status?.lanQr ?? null
  // only this PC's connections are sent the code
  const code = status?.pairingCode ?? null
  const httpsStatus = status?.lanHttps ?? null
  const firewall = enabled ? (status?.firewall ?? null) : null

  return (
    <section className="panel settings-section" aria-label="SECOND SCREEN">
      <h2 className="label">
        <Tip help="lan.section">
          <span>SECOND SCREEN</span>
        </Tip>
      </h2>
      <Tip help="lan.access" button block>
        <button
          type="button"
          className={`touch-target ${enabled ? 'primary' : ''}`}
          aria-label="LAN ACCESS"
          aria-pressed={enabled}
          disabled={busy}
          onClick={() => void run(() => updateSettings({ lanEnabled: !enabled }))}
        >
          LAN ACCESS · {enabled ? 'ON' : 'OFF'}
        </button>
      </Tip>
      {firewall && (
        <>
          <div className="fw-row">
            <p className={`label ${firewall.state === 'allowed' ? 'green' : 'amber'}`}>FIREWALL · {firewall.state === 'allowed' ? 'OK' : 'NOT OK'}</p>
            {firewall.state === 'blocked' && (
              <button type="button" className="touch-target amber" disabled={!local || busy} onClick={() => void run(() => fixFirewall())}>
                FIX
              </button>
            )}
            {firewall.state === 'fixing' && (
              <button type="button" className="touch-target amber" disabled>
                WAITING…
              </button>
            )}
          </div>
          {firewall.profile === 'Public' && <p className="label fw-public">PUBLIC NETWORK</p>}
          {!local && firewall.state === 'blocked' && <p className="label">{CHANGE_ON_PC}</p>}
        </>
      )}
      {enabled && !local && httpsStatus?.state === 'on' && window.location.protocol === 'http:' && (
        <div className="fw-row">
          <p className="label amber">THIS DEVICE · HTTP</p>
          <a className="touch-target" href="/setup">
            INSTALL CERTIFICATE
          </a>
        </div>
      )}
      {!enabled ? (
        <p className="label">OFF · ONLY THIS PC CAN CONNECT</p>
      ) : url === null ? (
        <p className="label amber">NO LAN ADDRESS FOUND</p>
      ) : (
        <>
          {local && code !== null ? (
            <>
              <p className="label">ENTER THE PAIRING CODE ON THE OTHER DEVICE, OR SCAN THE QR CODE</p>
              <button type="button" className="touch-target" onClick={() => setShown((s) => !s)}>
                {shown ? 'HIDE' : 'SHOW'}
              </button>
              {shown && (
                <div className="lan-pairing">
                  <p className="pairing-code mono" aria-label="Pairing code">
                    {formatCode(code)}
                  </p>
                  {qr && <img src={qr} alt="Pairing QR code" width={200} height={200} />}
                  <p className="mono">{url}</p>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="label">{CODE_ON_PC}</p>
              <p className="mono">{url}</p>
            </>
          )}
          {local && status?.codeRotation && <CodeRotationNotice rotation={status.codeRotation} />}
          <Tip help="lan.rotateCode" button block>
            <button type="button" className="touch-target" disabled={!local || busy} onClick={() => void run(() => updateSettings({ rotateCode: true }))}>
              ROTATE CODE
            </button>
          </Tip>
          {!local && <p className="label">{CHANGE_ON_PC}</p>}
          <Tip help="lan.unpairAll" button block>
            <button type="button" className="touch-target" disabled={!local || busy} onClick={() => void run(() => updateSettings({ rotateToken: true }))}>
              UNPAIR ALL DEVICES
            </button>
          </Tip>
          <p className="label">DISCONNECTS EVERY PAIRED DEVICE AND CHANGES THE CODE</p>
          {!local && <p className="label">{CHANGE_ON_PC}</p>}
        </>
      )}
      {enabled && (
        <Tip help="lan.https" button block>
          <button
            type="button"
            className={`touch-target ${httpsOn ? 'primary' : ''}`}
            aria-label="LAN HTTPS"
            aria-pressed={httpsOn}
            disabled={!local || busy}
            onClick={() => void run(() => updateSettings({ lanHttps: !httpsOn }))}
          >
            HTTPS · {httpsOn ? 'ON' : 'OFF'}
          </button>
        </Tip>
      )}
      {enabled && !local && <p className="label">{LAN_HTTPS_LOCAL_ONLY}</p>}
      {enabled && httpsStatus?.state === 'unavailable' && (
        <>
          <p className="label amber">HTTPS UNAVAILABLE — DEVICES USE HTTP</p>
          {httpsStatus.reason && <p className="label">{httpsStatus.reason}</p>}
        </>
      )}
      {enabled && httpsStatus?.state === 'on' && httpsStatus.setupUrl && (
        // the setup page carries no token: it is shown without SHOW
        <section className="lan-pairing" aria-label="DEVICE SETUP">
          <h3 className="label">DEVICE SETUP</h3>
          <p className="label">INSTALL ON EACH DEVICE ONCE · SCAN, DOWNLOAD THE CERTIFICATE, FOLLOW THE STEPS</p>
          {httpsStatus.caReplaced && (
            <>
              <p className="label amber">{CA_REPLACED_NOTICE}</p>
              <button type="button" className="touch-target" disabled={busy} onClick={() => void run(() => updateSettings({ dismissCaNotice: true }))}>
                GOT IT
              </button>
            </>
          )}
          {httpsStatus.caExpiresSoon && <p className="label amber">{CA_EXPIRES_SOON_NOTICE}</p>}
          {httpsStatus.setupQr && <img src={httpsStatus.setupQr} alt="Device setup QR code" width={200} height={200} />}
          <p className="mono">{httpsStatus.setupUrl}</p>
          <p className="mono">
            {httpsStatus.caName} · SHA-256 {httpsStatus.caFingerprint}
          </p>
          <p className="label">COMPARE THIS NAME AND FINGERPRINT WITH THE CERTIFICATE ON EACH DEVICE</p>
        </section>
      )}
      <PortRow port={port} />
      {/* persistent status (CF-R11): shown while the server reports it (PORT <n> IS IN USE — CHOOSE ANOTHER) */}
      {status?.lanError && (
        <div className="banner red" role="alert">
          <span>{status.lanError}</span>
        </div>
      )}
      <InlineError text={error} />
    </section>
  )
}

const PROVIDER_LABELS: { id: ReaderProvider; label: string }[] = [
  { id: 'claude', label: 'CLAUDE' },
  { id: 'openai', label: 'OPENAI' },
  { id: 'ocr', label: 'OCR ONLY' }
]
const KEY_SOURCE_TEXT: Record<KeySource, string> = { app: 'KEY SET · IN APP', env: 'KEY SET · ENVIRONMENT', none: 'NO KEY' }

function KeyRow({ provider, label, source, unreadable }: { provider: KeyProvider; label: string; source: KeySource; unreadable: boolean }): React.JSX.Element {
  const { updateSettings, local } = useBca()
  const { error, busy, run } = useAction()
  const [key, setKey] = useState('')
  const trimmed = key.trim()
  const set = (): Promise<void> =>
    run(async () => {
      await updateSettings({ setKey: { provider, key: trimmed } })
      setKey('') // the key is never kept or shown after it is sent
    })
  return (
    <div className="key-row">
      <div className="settings-row">
        <span className="label">
          <Tip help="reader.key">
            <span>{label} API KEY</span>
          </Tip>
        </span>
        <span className={`label ${source === 'none' ? 'amber' : ''}`}>{KEY_SOURCE_TEXT[source]}</span>
      </div>
      {unreadable && <p className="label amber">KEY CAN'T BE READ ON THIS PC — SET IT AGAIN</p>}
      <div className="settings-row">
        <input
          className="field-input mono"
          type="password"
          autoComplete="new-password"
          data-lpignore="true"
          data-1p-ignore="true"
          disabled={!local}
          aria-label={`${label} API key`}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <button type="button" className="touch-target" disabled={!local || busy || trimmed === ''} aria-label={`SET ${label} KEY`} onClick={() => void set()}>
          SET
        </button>
        <button
          type="button"
          className="touch-target"
          disabled={!local || busy || (source !== 'app' && !unreadable)}
          aria-label={`CLEAR ${label} KEY`}
          onClick={() => void run(() => updateSettings({ clearKey: provider }))}
        >
          CLEAR
        </button>
      </div>
      {!local && <p className="label">API KEYS CAN ONLY BE CHANGED ON THIS PC</p>}
      <InlineError text={error} />
    </div>
  )
}

/**
 * The Claude workspace id, needed only by keys not scoped to a workspace. Part of the key setup, so like a key it
 * is changed only on this PC and never shown again: clients only learn whether one is set.
 */
function WorkspaceRow({ isSet }: { isSet: boolean }): React.JSX.Element {
  const { updateSettings, local } = useBca()
  const { error, busy, run } = useAction()
  const [id, setId] = useState('')
  const trimmed = id.trim()
  const set = (): Promise<void> =>
    run(async () => {
      await updateSettings({ reader: { claudeWorkspaceId: trimmed } })
      setId('')
    })
  return (
    <div className="key-row">
      <div className="settings-row">
        <span className="label">
          <Tip help="reader.workspace">
            <span>CLAUDE WORKSPACE ID · ONLY FOR KEYS NOT SCOPED TO A WORKSPACE</span>
          </Tip>
        </span>
        <span className="label">{isSet ? 'WORKSPACE ID SET' : 'NO WORKSPACE ID'}</span>
      </div>
      <div className="settings-row">
        <input className="field-input mono" type="text" disabled={!local} aria-label="Claude workspace ID" value={id} onChange={(e) => setId(e.target.value)} />
        <button type="button" className="touch-target" disabled={!local || busy || trimmed === ''} aria-label="SET CLAUDE WORKSPACE ID" onClick={() => void set()}>
          SET
        </button>
        <button
          type="button"
          className="touch-target"
          disabled={!local || busy || !isSet}
          aria-label="CLEAR CLAUDE WORKSPACE ID"
          onClick={() => void run(() => updateSettings({ reader: { claudeWorkspaceId: null } }))}
        >
          CLEAR
        </button>
      </div>
      {!local && <p className="label">{WORKSPACE_LOCAL_ONLY}</p>}
      <InlineError text={error} />
    </div>
  )
}

/** A text input with its own SAVE button; follows the saved value when it changes elsewhere. */
function SavedTextRow({
  label,
  value,
  placeholder,
  disabled = false,
  onSave
}: {
  label: string
  value: string
  placeholder?: string
  disabled?: boolean
  onSave: (v: string) => Promise<void>
}): React.JSX.Element {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const trimmed = text.trim()
  return (
    <div className="settings-row">
      <input className="field-input mono" type="text" aria-label={label} placeholder={placeholder} disabled={disabled} value={text} {...selectOnFocusProps} onChange={(e) => setText(e.target.value)} />
      <button type="button" className="touch-target" aria-label={`SAVE ${label}`} disabled={disabled || trimmed === '' || trimmed === value} onClick={() => void onSave(trimmed)}>
        SAVE
      </button>
    </div>
  )
}

export const RECORD_PROMPT = 'PRESS KEYS… (ESC TO CANCEL)'

/**
 * A hotkey (the capture hotkey, an overlay action's), recorded: a click or focus listens (the prompt in cyan), the
 * next key with a modifier (or an F-key alone) is shown as its accelerator, a modifier alone keeps listening, Esc
 * restores the last value and Backspace or Delete empties the field. A refused combination says why in amber. SAVE
 * sends it, as before. `label` names the field and its SAVE button.
 */
function HotkeyRow({ label, value, disabled, onSave }: { label: string; value: string; disabled: boolean; onSave: (v: string) => Promise<void> }): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  const [recording, setRecording] = useState(false)
  const [why, setWhy] = useState<string | null>(null)
  // the value to restore on Esc: what the field showed when recording started
  const before = useRef(value)
  useEffect(() => setDraft(value), [value])
  const start = (): void => {
    if (disabled || recording) return
    before.current = draft
    setWhy(null)
    setRecording(true)
  }
  const stop = (restore: boolean): void => {
    if (restore) setDraft(before.current)
    setWhy(null)
    setRecording(false)
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (!recording) return
    // Tab and Shift+Tab move focus on as usual: recording stops, nothing recorded
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) return stop(true)
    e.preventDefault()
    const combo = comboOf(e)
    if (combo.kind === 'wait') return
    if (combo.kind === 'cancel') return stop(true)
    if (combo.kind === 'invalid') return setWhy(combo.reason)
    setDraft(combo.kind === 'clear' ? '' : combo.accelerator)
    stop(false)
  }
  return (
    <>
      <div className="settings-row">
        <input
          className={`field-input mono hotkey-field${recording ? ' recording' : ''}`}
          type="text"
          readOnly
          aria-label={label}
          disabled={disabled}
          placeholder={recording ? RECORD_PROMPT : undefined}
          value={recording ? '' : draft}
          onClick={start}
          onFocus={start}
          onBlur={() => recording && stop(true)}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="touch-target" aria-label={`SAVE ${label}`} disabled={disabled || recording || draft === '' || draft === value} onClick={() => void onSave(draft)}>
          SAVE
        </button>
      </div>
      {why && <p className="label amber">{why}</p>}
    </>
  )
}

/** The screen capture: the capture hotkey, keeping the crops, and the crop calibration; changed on this PC only. */
function CaptureSection({
  settings,
  status,
  onCalibrate,
  onCalibrateFreight
}: {
  settings: PublicSettings
  status: StatusMsg | null
  onCalibrate?: () => void
  onCalibrateFreight?: () => void
}): React.JSX.Element {
  const { updateSettings, forgetFreight, openCapturesFolder, local } = useBca()
  const { error, busy, run } = useAction()
  const { capture } = settings
  const patch = (p: SettingsPatch): Promise<void> => run(() => updateSettings(p))
  // the box sizes taught in freight reviews (Polish 2 §4.3); forgetting them is this PC's
  const taught = Object.entries(status?.taughtSizes ?? {})
    .map(([size, n]) => [Number(size), n] as const)
    .filter(([, n]) => n > 0)
    .sort((a, b) => a[0] - b[0])
  return (
    <section className="panel settings-section" aria-label="CAPTURE">
      <h2 className="label">
        <Tip help="capture.section">
          <span>CAPTURE</span>
        </Tip>
      </h2>
      <h3 className="label">
        <Tip help="capture.hotkey">
          <span>CAPTURE HOTKEY</span>
        </Tip>
      </h3>
      <HotkeyRow label="Capture hotkey" value={capture.hotkey} disabled={!local} onSave={(v) => patch({ capture: { hotkey: v } })} />
      {status?.hotkeyError && <p className="label amber">{status.hotkeyError}</p>}
      <Tip help="capture.store" button block>
        <button
          type="button"
          className="touch-target"
          aria-pressed={capture.storeCaptures}
          disabled={!local || busy}
          onClick={() => void patch({ capture: { storeCaptures: !capture.storeCaptures } })}
        >
          STORE CAPTURES · {capture.storeCaptures ? 'ON' : 'OFF'}
        </button>
      </Tip>
      <Tip help="capture.autoAdd" button block>
        <button
          type="button"
          className="touch-target"
          aria-pressed={capture.autoAddClean}
          disabled={!local || busy}
          onClick={() => void patch({ capture: { autoAddClean: !capture.autoAddClean } })}
        >
          AUTO-ADD CLEAN SCANS · {capture.autoAddClean ? 'ON' : 'OFF'}
        </button>
      </Tip>
      <Tip help="capture.autoScan" button block>
        <button
          type="button"
          className="touch-target"
          aria-pressed={capture.autoScanOnAccept}
          disabled={!local || busy}
          onClick={() => void patch({ capture: { autoScanOnAccept: !capture.autoScanOnAccept } })}
        >
          AUTO-SCAN ON CONTRACT ACCEPT · {capture.autoScanOnAccept ? 'ON' : 'OFF'}
        </button>
      </Tip>
      <Tip help="capture.sound" button block>
        <button
          type="button"
          className="touch-target"
          aria-pressed={capture.shutterSound}
          disabled={!local || busy}
          onClick={() => void patch({ capture: { shutterSound: !capture.shutterSound } })}
        >
          CAPTURE SOUND · {capture.shutterSound ? 'ON' : 'OFF'}
        </button>
      </Tip>
      <Tip help="capture.calibrate" button block>
        <button type="button" className="touch-target primary" onClick={() => onCalibrate?.()}>
          CALIBRATE
        </button>
      </Tip>
      <Tip help="capture.calibrateFreight" button block>
        <button type="button" className="touch-target" onClick={() => onCalibrateFreight?.()}>
          CALIBRATE FREIGHT TERMINAL · {capture.freightCrop ? 'SET' : 'NOT SET'}
        </button>
      </Tip>
      <div role="group" aria-label="TAUGHT BOX SIZES" className="taught-sizes">
        <h3 className="label">
        <Tip help="capture.taught">
          <span>TAUGHT BOX SIZES</span>
        </Tip>
      </h3>
        {taught.length === 0 ? (
          <p className="label">NONE TAUGHT YET</p>
        ) : (
          taught.map(([size, n]) => (
            <p key={size} className="taught-size">
              <span className="mono">
                {size} SCU · {n}
              </span>
              <button type="button" className="touch-target" disabled={!local || busy} onClick={() => void run(() => forgetFreight(size))}>
                FORGET {size} SCU
              </button>
            </p>
          ))
        )}
        <button type="button" className="touch-target" disabled={!local || busy || taught.length === 0} onClick={() => void run(() => forgetFreight(null))}>
          FORGET ALL
        </button>
      </div>
      {/* the reads kept with REPORT READ (§4); their captures are in the captures folder on this PC */}
      <p className="taught-size">
        <span className="label">REPORTED READS · {status?.reportedReads?.length ?? 0}</span>
        <button type="button" className="touch-target" disabled={!local || busy} onClick={() => void run(() => openCapturesFolder())}>
          OPEN FOLDER
        </button>
      </p>
      {!local && <p className="label">{CHANGE_ON_PC}</p>}
      <InlineError text={error} />
    </section>
  )
}

const OVERLAY_HOTKEYS: { action: OverlayAction; label: string; help: HelpId }[] = [
  { action: 'edit', label: 'EDIT MODE', help: 'overlay.edit' },
  { action: 'prev', label: 'PREVIOUS STEP', help: 'overlay.prev' },
  { action: 'next', label: 'NEXT STEP', help: 'overlay.next' },
  { action: 'hide', label: 'HIDE / SHOW', help: 'overlay.hide' }
]

/** One overlay action's hotkey; a refused one (e.g. HOTKEY ALREADY USED) says why under its row. */
function OverlayHotkeyRow({ action, label, help, value }: { action: OverlayAction; label: string; help: HelpId; value: string }): React.JSX.Element {
  const { updateSettings, local } = useBca()
  const { error, run } = useAction()
  return (
    <>
      <h3 className="label">
        <Tip help={help}>
          <span>{label}</span>
        </Tip>
      </h3>
      <HotkeyRow label={label} value={value} disabled={!local} onSave={(v) => run(() => updateSettings({ overlay: { hotkeys: { [action]: v } } }))} />
      <InlineError text={error} />
    </>
  )
}

/** The in-game overlay: on/off and its four hotkeys; changed on this PC only. Its layout is edited in the overlay. */
function OverlaySection({ settings }: { settings: PublicSettings }): React.JSX.Element {
  const { updateSettings, local } = useBca()
  const { error, busy, run } = useAction()
  const { overlay } = settings
  return (
    <section className="panel settings-section" aria-label="OVERLAY">
      <h2 className="label">
        <Tip help="overlay.section">
          <span>OVERLAY</span>
        </Tip>
      </h2>
      <Tip help="overlay.enabled" button block>
        <button
          type="button"
          className={`touch-target ${overlay.enabled ? 'primary' : ''}`}
          aria-pressed={overlay.enabled}
          disabled={!local || busy}
          onClick={() => void run(() => updateSettings({ overlay: { enabled: !overlay.enabled } }))}
        >
          IN-GAME OVERLAY · {overlay.enabled ? 'ON' : 'OFF'}
        </button>
      </Tip>
      <InlineError text={error} />
      {OVERLAY_HOTKEYS.map(({ action, label, help }) => (
        <OverlayHotkeyRow key={action} action={action} label={label} help={help} value={overlay.hotkeys[action]} />
      ))}
      <p className="label">THE GAME MUST RUN IN BORDERLESS WINDOWED MODE. THE GAME ALSO RECEIVES THESE KEYS: PICK KEYS IT DOES NOT USE.</p>
      {!local && <p className="label">{CHANGE_ON_PC}</p>}
    </section>
  )
}

/** What Game.log says, only what is known, or NOTHING YET. */
export function logFlightText(log: LogFlightState): string {
  const parts: string[] = []
  if (log.shipClass !== null) parts.push(`SHIP ${log.shipClass.toUpperCase()}`)
  if (log.armistice !== null) parts.push(`ARMISTICE ${log.armistice ? 'YES' : 'NO'}`)
  if (log.jurisdiction !== null) parts.push(`JURISDICTION ${log.jurisdiction.toUpperCase()}`)
  if (log.quantum.destination !== null) parts.push(`QUANTUM TO ${log.quantum.destination.toUpperCase()}`)
  else if (log.quantum.calibrating) parts.push('QUANTUM CALIBRATING')
  return parts.length > 0 ? parts.join(' · ') : 'NOTHING YET'
}

const FLIGHT_SKIN_LABELS: ReadonlyArray<{ id: FlightSkin; label: string }> = [
  { id: 'keycaps', label: 'KEYCAPS' },
  { id: 'tiles', label: 'TILES' }
]

/** the FLIGHT tab's two layouts; each screen keeps its own choice (owner, 2026-12-20) */
const FLIGHT_LAYOUT_LABELS: ReadonlyArray<{ id: FlightLayout; label: string }> = [
  { id: 'panels', label: 'PANELS' },
  { id: 'mfd', label: 'MFD' }
]

/**
 * Flight data: the game telemetry on/off (this PC only) and its state, the FLIGHT SKIN (shared by every client, so a
 * tablet may change it too, D1), and what Game.log says. The toggle and the skin pair each run their own request,
 * so a refused skin shows under the pair, not under the toggle. FLIGHT LAYOUT (PANELS or MFD) is kept on this screen only.
 */
function FlightSection({ settings }: { settings: PublicSettings }): React.JSX.Element {
  const { updateSettings, local, flight } = useBca()
  const telemetry = useAction()
  const allow = useAction()
  const lan = useAction()
  const skin = useAction()
  const sounds = useAction()
  const [localSound, setLocalSound] = useState(readLocalSound)
  const layout = useLayout()
  const on = settings.flight.telemetry
  const allowOn = settings.flight.allowActions
  const lanOn = settings.flight.lanTelemetry
  const soundsOn = settings.flight.sounds
  return (
    <section className="panel settings-section" aria-label="FLIGHT">
      <h2 className="label">
        <span>FLIGHT</span>
      </h2>
      <Tip help="flight.telemetry" button block>
        <button
          type="button"
          className={`touch-target ${on ? 'primary' : ''}`}
          aria-pressed={on}
          disabled={!local || telemetry.busy}
          onClick={() => void telemetry.run(() => updateSettings({ flight: { telemetry: !on } }))}
        >
          GAME TELEMETRY · {on ? 'ON' : 'OFF'}
        </button>
      </Tip>
      <InlineError text={telemetry.error} />
      {!local && <p className="label">{CHANGE_ON_PC}</p>}
      {flight && <PassphraseRow view={flight.passphrase} />}
      <Tip help="flight.allowActions" button block>
        <button
          type="button"
          className={`touch-target ${allowOn ? 'primary' : ''}`}
          aria-pressed={allowOn}
          disabled={!local || allow.busy}
          onClick={() => void allow.run(() => updateSettings({ flight: { allowActions: !allowOn } }))}
        >
          ALLOW BCA TO SEND ACTIONS TO THE GAME · {allowOn ? 'ON' : 'OFF'}
        </button>
      </Tip>
      <InlineError text={allow.error} />
      {!local && <p className="label">{CHANGE_ON_PC}</p>}
      <Tip help="flight.lanTelemetry" button block>
        <button
          type="button"
          className={`touch-target ${lanOn ? 'primary' : ''}`}
          aria-pressed={lanOn}
          disabled={!local || lan.busy}
          onClick={() => void lan.run(() => updateSettings({ flight: { lanTelemetry: !lanOn } }))}
        >
          SHOW TELEMETRY ON SECOND SCREENS · {lanOn ? 'ON' : 'OFF'}
        </button>
      </Tip>
      <InlineError text={lan.error} />
      {!local && <p className="label">{CHANGE_ON_PC}</p>}
      <h3 className="label">FLIGHT LAYOUT · THIS SCREEN</h3>
      <div className="segmented" role="group" aria-label="Flight layout on this screen">
        {FLIGHT_LAYOUT_LABELS.map((k) => (
          <button key={k.id} type="button" className="touch-target" aria-pressed={layout === k.id} onClick={() => writeLayout(k.id)}>
            {k.label}
          </button>
        ))}
      </div>
      <h3 className="label">FLIGHT SKIN{layout === 'mfd' ? ' · PANELS ONLY' : ''}</h3>
      <div className="segmented" role="group" aria-label="Flight skin">
        {FLIGHT_SKIN_LABELS.map((k) => (
          <button key={k.id} type="button" className="touch-target" aria-pressed={settings.flight.skin === k.id} disabled={skin.busy} onClick={() => void skin.run(() => updateSettings({ flight: { skin: k.id } }))}>
            {k.label}
          </button>
        ))}
      </div>
      <InlineError text={skin.error} />
      <Tip help="flight.sounds" button block>
        <button
          type="button"
          className={`touch-target ${soundsOn ? 'primary' : ''}`}
          aria-pressed={soundsOn}
          disabled={sounds.busy}
          onClick={() => void sounds.run(() => updateSettings({ flight: { sounds: !soundsOn } }))}
        >
          FLIGHT SOUNDS · {soundsOn ? 'ON' : 'OFF'}
        </button>
      </Tip>
      <InlineError text={sounds.error} />
      {/* main plays the sounds on the PC; a tablet plays its own presses only when this browser says so */}
      {!local && (
        <Tip help="flight.localSound" button block>
          <button
            type="button"
            className={`touch-target ${localSound ? 'primary' : ''}`}
            aria-pressed={localSound}
            onClick={() => {
              writeLocalSound(!localSound)
              setLocalSound(!localSound)
            }}
          >
            LOCAL SOUND · {localSound ? 'ON' : 'OFF'}
          </button>
        </Tip>
      )}
      {flight && (
        <>
          <p className="label">{telemetryStateText(flight.telemetry)}</p>
          {flight.telemetry.build !== null && <p className="label">GAME BUILD {flight.telemetry.build}</p>}
          <h3 className="label">FROM THE GAME LOG</h3>
          <p className="label">{logFlightText(flight.log)}</p>
        </>
      )}
      <ActionLogView />
    </section>
  )
}

const PROFILE_MISS_TEXT: Record<NonNullable<PassphraseView['profileMiss']>, string> = {
  'no-profile': 'NO GAME PROFILE FOUND NEXT TO THE GAME LOG',
  missing: 'THE GAME PROFILE HAS NO PASSPHRASE: TURN ON GAME TELEMETRY IN THE GAME',
  invalid: "THE GAME PROFILE'S PASSPHRASE CAN'T BE READ"
}

/** Where the passphrase comes from, said without the passphrase. */
export function passphraseText(view: PassphraseView): string {
  if (view.source === 'manual') return 'SET IN BCA'
  if (view.source === 'profile') return 'FROM THE GAME PROFILE'
  return `MISSING · ${view.profileMiss === null ? 'PASTE IT BELOW' : PROFILE_MISS_TEXT[view.profileMiss]}`
}

/**
 * The game's telemetry passphrase: where it comes from, and a field to paste one (this PC only, like an API key: sent
 * once, never kept or shown). CLEAR goes back to the game profile's.
 */
function PassphraseRow({ view }: { view: PassphraseView }): React.JSX.Element {
  const { updateSettings, local } = useBca()
  const { error, busy, run } = useAction()
  const [text, setText] = useState('')
  const trimmed = text.trim()
  const set = (): Promise<void> =>
    run(async () => {
      await updateSettings({ setPassphrase: trimmed })
      setText('')
    })
  return (
    <div className="key-row">
      <div className="settings-row">
        <span className="label">
          <Tip help="flight.passphrase">
            <span>TELEMETRY PASSPHRASE</span>
          </Tip>
        </span>
        <span className={`label ${view.source === 'none' ? 'amber' : ''}`}>{passphraseText(view)}</span>
      </div>
      {view.unreadable && <p className="label amber">PASSPHRASE CAN'T BE READ ON THIS PC — SET IT AGAIN</p>}
      {local && (
        <div className="settings-row">
          <input
            className="field-input mono"
            type="password"
            autoComplete="new-password"
            data-lpignore="true"
            data-1p-ignore="true"
            aria-label="Telemetry passphrase"
            placeholder={view.source === 'none' ? 'PASTE THE GAME PASSPHRASE' : 'PASTE ONE TO OVERRIDE'}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="button" className="touch-target" disabled={busy || trimmed === ''} aria-label="SET TELEMETRY PASSPHRASE" onClick={() => void set()}>
            SET
          </button>
          <button
            type="button"
            className="touch-target"
            disabled={busy || (view.source !== 'manual' && !view.unreadable)}
            aria-label="CLEAR TELEMETRY PASSPHRASE"
            onClick={() => void run(() => updateSettings({ clearPassphrase: true }))}
          >
            CLEAR
          </button>
        </div>
      )}
      <InlineError text={error} />
    </div>
  )
}

/** A local clock time with seconds: `14:32:07`. */
const clockSeconds = (iso: string): string => {
  const d = new Date(iso)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':')
}

/** One action log line: `14:32:07 · GEAR · v_deploy_landing_system · OK · PC` (— when refused before an action was chosen). */
const actionLogLine = (e: ActionLogEntry): string =>
  [clockSeconds(e.at), e.id.toUpperCase(), e.action || '—', e.result.toUpperCase(), e.from.toUpperCase()].join(' · ')

/** The FLIGHT action log, newest first: read from main when the section opens and on REFRESH. */
function ActionLogView(): React.JSX.Element {
  const { actionLog } = useBca()
  const [entries, setEntries] = useState<ActionLogEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const mounted = useRef(true)
  const load = useCallback(async () => {
    setError(null)
    setBusy(true)
    try {
      const read = await actionLog()
      if (mounted.current) setEntries(read)
    } catch (e) {
      if (mounted.current) setError(messageOf(e))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }, [actionLog])
  useEffect(() => {
    mounted.current = true
    void load()
    return () => {
      mounted.current = false
    }
  }, [load])
  return (
    <>
      <div className="settings-row action-log-head">
        <h3 className="label">ACTION LOG</h3>
        <button type="button" className="touch-target" disabled={busy} onClick={() => void load()}>
          REFRESH
        </button>
      </div>
      {entries !== null && entries.length === 0 && <p className="label">NO ACTIONS YET</p>}
      {entries !== null && entries.length > 0 && (
        <ul className="action-log mono" aria-label="Action log">
          {entries
            .map((e, i) => <li key={i}>{actionLogLine(e)}</li>)
            .reverse()}
        </ul>
      )}
      <InlineError text={error} />
    </>
  )
}

function ReaderSection({ settings, status }: { settings: PublicSettings; status: StatusMsg | null }): React.JSX.Element {
  // which model reads this PC's screen crops, and its keys: changed on this PC only
  const { updateSettings, local } = useBca()
  const { error, busy, run } = useAction()
  const { reader } = settings
  const keys = status?.keys ?? { claude: 'none', openai: 'none' }
  const unreadable = status?.keysUnreadable ?? { claude: false, openai: false }
  const patch = (p: SettingsPatch): Promise<void> => run(() => updateSettings(p))

  return (
    <section className="panel settings-section" aria-label="SCREEN READING">
      <h2 className="label">
        <Tip help="reader.section">
          <span>SCREEN READING</span>
        </Tip>
      </h2>
      <div className="segmented" role="group" aria-label="Reader provider">
        {PROVIDER_LABELS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="touch-target"
            aria-pressed={reader.provider === p.id}
            disabled={!local || busy}
            onClick={() => void patch({ reader: { provider: p.id } })}
          >
            {p.label}
          </button>
        ))}
      </div>
      {!local && <p className="label">{CHANGE_ON_PC}</p>}
      <h3 className="label">
        <Tip help="reader.claudeModel">
          <span>CLAUDE MODEL</span>
        </Tip>
      </h3>
      <SavedTextRow label="Claude model" value={reader.claudeModel} disabled={!local} onSave={(v) => patch({ reader: { claudeModel: v } })} />
      <WorkspaceRow isSet={reader.claudeWorkspaceIdSet} />
      <h3 className="label">
        <Tip help="reader.openaiModel">
          <span>OPENAI MODEL</span>
        </Tip>
      </h3>
      <SavedTextRow label="OpenAI model" value={reader.openaiModel ?? ''} placeholder="not set" disabled={!local} onSave={(v) => patch({ reader: { openaiModel: v } })} />
      <KeyRow provider="claude" label="CLAUDE" source={keys.claude} unreadable={unreadable.claude} />
      <KeyRow provider="openai" label="OPENAI" source={keys.openai} unreadable={unreadable.openai} />
      <p className="label">KEYS ARE ENCRYPTED ON THIS PC AND NEVER SHOWN AGAIN · OCR NEEDS NO KEY</p>
      <InlineError text={error} />
    </section>
  )
}

export interface SettingsScreenProps {
  onCalibrate?: () => void
  /** opens CALIBRATE for the FREIGHT MANAGER terminal's crop (Polish 2 §4.1) */
  onCalibrateFreight?: () => void
  /** opens CALIBRATE HOLOGRAM (this PC only) for the selected ship */
  onCalibrateHologram?: () => void
  /**
   * a request to bring a section into view: each new `n` (> 0) scrolls the section whose aria-label is `section` to
   * the top (the ship chip, the guide's GO); SHIP also focuses its search
   */
  focus?: { section: SettingsSection; n: number }
}

export function SettingsScreen({ onCalibrate, onCalibrateFreight, onCalibrateHologram, focus }: SettingsScreenProps = {}): React.JSX.Element {
  const { state, settings, status, ships, local, checkForUpdate } = useBca()
  const root = useRef<HTMLDivElement>(null)
  const ready = state !== null && settings !== null
  const focusN = focus?.n ?? 0
  const focusSection = focus?.section
  // SHIP handles its own request (it also focuses the search); the other sections only scroll into view
  useEffect(() => {
    if (!ready || focusN === 0 || !focusSection || focusSection === 'SHIP') return
    root.current?.querySelector<HTMLElement>(`section[aria-label="${focusSection}"]`)?.scrollIntoView?.({ block: 'start' })
  }, [ready, focusN, focusSection])

  if (!state || !settings) {
    return (
      <section className="panel placeholder" aria-label="SETTINGS">
        <p className="label">WAITING FOR DATA…</p>
      </section>
    )
  }

  return (
    <div className="settings" ref={root}>
      <div className="settings-col">
        <LogSection settings={settings} status={status} />
        <LanSection enabled={settings.lanEnabled} httpsOn={settings.lanHttps} port={settings.lanPort} status={status} />
        <AboutSection appVersion={status?.appVersion ?? null} update={status?.update ?? null} onCheckUpdate={local ? checkForUpdate : undefined} />
      </div>
      <div className="settings-col">
        <ShipSection ships={ships} shipName={state.shipName} focus={focusSection === 'SHIP' ? focusN : 0} onCalibrateHologram={onCalibrateHologram} />
        <CaptureSection settings={settings} status={status} onCalibrate={onCalibrate} onCalibrateFreight={onCalibrateFreight} />
        <OverlaySection settings={settings} />
        <FlightSection settings={settings} />
      </div>
      <div className="settings-col">
        <CostsSection costs={settings.costs} />
        <ReaderSection settings={settings} status={status} />
      </div>
    </div>
  )
}
