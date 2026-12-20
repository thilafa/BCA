import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, crashReporter, dialog, nativeImage, safeStorage, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import { loadReferenceData } from '../core/data/load'
import { stopWork, type StopWork } from '../core/hold/stopWork'
import { createAutoScan } from './capture/autoScan'
import { captureCrops, capturePreview } from './capture/capture'
import { createHotkey } from './capture/hotkey'
import { loadWin32KeyState } from './capture/keyState'
import { createKeyStateHotkey } from './capture/keyStateHotkey'
import { createHoloCalibrationStore } from './holo/calibrationStore'
import { createHoloGrids } from './holo/grids'
import { createHoloModels, createSerial } from './holo/models'
import { createHoloRoutes } from './holo/routes'
import { detectInstalls, type DetectedInstall } from './installDetect'
import { loadWin32Foreground, type Foreground } from './overlay/foreground'
import { createOverlayHotkeys } from './overlay/hotkeys'
import { OVERLAY_START, overlayAccepts, overlayReduce, type OverlayEvent } from './overlay/machine'
import { createOverlayWindow } from './overlay/window'
import { createRecorder } from './telemetry/recorder'
import { createTelemetryReader } from './telemetry/reader'
import { createSecretStore, keysUnreadable, keyStatus } from './secrets'
import { initialLogFlight } from '../core/log/flightLog'
import { startLogPipeline, type LogPipeline } from './logPipeline'
import { createQtLearner, createQtStore, seedQtFromBackups } from './qtLearning'
import { fitForAi, type ImageCodec } from './reader/aiImage'
import { createCaptureStore } from './reader/captureStore'
import { createClaudeReader } from './reader/claude'
import { createOpenAIReader } from './reader/openai'
import { createOcrThread } from './reader/ocrThread'
import { failedRead, readContract, type OrchestratorDeps } from './reader/orchestrator'
import { createFreightTemplateStore } from './reader/freightTemplates'
import { createPaddleReader, OCR_FILES, type Bitmap } from './reader/paddle'
import { rememberLastOcr, scanScreen } from './reader/scan'
import { READ_FAILED, type CaptureSettings, type OverlaySettings } from '../shared/protocol'
import { createLiveFrame } from './telemetry/liveFrame'
import { createFlightSpeeds } from './telemetry/flightSpeeds'
import { createActionGate } from './telemetry/actionGate'
import { createActionWiring } from './telemetry/actionWiring'
import { listTriggerableActions, triggerGameAction } from './telemetry/gameActions'
import { channelRootOf, createPassphraseSource } from './telemetry/passphrase'
import { createGameFacts } from '../core/telemetry/gameFacts'
import type { FlightSound } from '../shared/protocol'
import type { FlightView, HudFrame, LogFlightState, TelemetryFrame } from '../shared/telemetry'
import { resourcePath } from './resources'
import { loadNotices } from './notices'
import { createDeviceStore } from './deviceStore'
import { startServer, type ReadOutcome, type ServerHandle } from './server'
import { createFirewallMonitor } from './firewall/monitor'
import { runPowerShell } from './firewall/powershell'
import { openSettings, saveSettings } from './settings'
import { createSettingsController } from './settingsController'
import { createCrashLog, firstLine, type CrashLog } from './crashLog'
import { openTls } from './tls'
import { openPersistentStore } from './stateStore'
import { createUpdater } from './updater'
import { createViewStore } from './viewStore'

const SAVE_DEBOUNCE_MS = 250
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
/** userData/logs/main.log, from app ready on */
let crashLog: CrashLog | null = null
const logError = (what: string) => (e: unknown) => {
  console.error(`BCA: ${what}:`, errorText(e))
  crashLog?.log('error', { what, message: firstLine(e) })
}
/** "Name: message", with the cause's message when there is one (reader errors carry only scrubbed messages) */
const describe = (e: unknown): string => {
  if (!(e instanceof Error)) return 'unknown error'
  return e.cause === undefined ? `${e.name}: ${e.message}` : `${e.name}: ${e.message} (${errorText(e.cause)})`
}

let mainWindow: BrowserWindow | null = null
/** NEW WINDOW's windows (Connections), each with its slot (2, 3…): they come and go without quitting BCA */
const extraWindows = new Map<BrowserWindow, number>()
/** the main window's slot: WINDOW 1, the one that plays sounds */
const MAIN_SLOT = 1

/** PNG to raw pixels for the OCR engine (nativeImage bitmaps are BGRA on Windows). */
function decodeBitmap(png: Uint8Array): Bitmap {
  const img = nativeImage.createFromBuffer(Buffer.from(png))
  const { width, height } = img.getSize()
  return { width, height, data: img.toBitmap() }
}

/** Electron's image operations, for fitting a crop to the AI providers' limits. */
const nativeCodec: ImageCodec = {
  size: (image) => nativeImage.createFromBuffer(Buffer.from(image)).getSize(),
  resize: (image, width, height) => nativeImage.createFromBuffer(Buffer.from(image)).resize({ width, height, quality: 'best' }).toPNG(),
  jpeg: (image, quality) => nativeImage.createFromBuffer(Buffer.from(image)).toJPEG(quality)
}

/**
 * `partition`: a NEW WINDOW's own storage, so it remembers its own view (spec §4: per screen, never shared); the main
 * window keeps the default one
 */
function createWindow(url: string, partition?: string, onContents?: (wc: Electron.WebContents) => void): BrowserWindow {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1024,
    minHeight: 640,
    title: 'BCA',
    backgroundColor: '#0b0e10',
    // the capture shutter sound (Web Audio) plays while the game is in front: no user gesture is needed to start
    // audio. Background throttling stays on (it slows timers and frames, not audio or socket messages)
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, autoplayPolicy: 'no-user-gesture-required', ...(partition && { partition }) }
  })
  onContents?.(win.webContents)
  // Keep the title set here instead of letting the page override it.
  win.on('page-title-updated', (e) => e.preventDefault())
  const openExternal = (target: string): void => {
    if (/^https?:\/\//i.test(target)) shell.openExternal(target).catch(logError('opening an external link failed'))
  }
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    openExternal(target)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, target) => {
    if (new URL(target).origin === new URL(url).origin) return
    e.preventDefault()
    openExternal(target)
  })
  win.loadURL(url).catch(logError('loading the window failed'))
  return win
}

async function main(): Promise<void> {
  // the SINCE BCA OPENED earnings scope starts here (Polish 4)
  const startedAt = new Date().toISOString()
  await app.whenReady()
  const userData = app.getPath('userData')
  crashLog = createCrashLog({ dir: join(userData, 'logs'), version: app.getVersion() })
  crashLog.watchApp(app)
  crashLog.watchProcess(process)
  crashLog.log('start', { pid: process.pid })
  const settingsFile = join(userData, 'settings.json')
  const stateFile = join(userData, 'state.json')
  const secrets = createSecretStore(join(userData, 'secrets.json'), safeStorage)
  // an unreadable settings file is left alone: defaults in memory, never saved over
  const opened = openSettings(settingsFile)
  if (opened.error) console.error(`BCA: ${opened.error}`)
  const initialSettings = opened.settings
  const ref = loadReferenceData(resourcePath('data', 'reference'))
  /** every request to FleetYards (hologram models and cargo grids) waits for the one before it */
  const fleetyards = createSerial()
  let server: ServerHandle | null = null
  // quantum travel times learned from the owner's own jumps (Polish 3), in userData; clients get them with the status
  const qtStore = createQtStore({ file: join(userData, 'qt-learned.json'), onError: logError('saving the learned QT times failed') })
  const qtLearner = createQtLearner({ ref, store: qtStore, onChange: () => server?.broadcastStatus() })
  let qtSeeding = false
  // the view every screen shares (hold camera, held stop), in userData; clients get it over the socket
  const view = createViewStore({ file: join(userData, 'view.json'), onChange: () => server?.broadcastView(), onError: logError('reading or saving the shared view failed') })
  // the paired LAN devices Connections lists while they are away, in userData next to settings.json
  const devices = createDeviceStore({ file: join(userData, 'devices.json'), debounceMs: SAVE_DEBOUNCE_MS, onError: logError('reading or saving the paired devices failed') })
  // Windows Firewall for the LAN port (spec §1): checked when LAN binds and on a slow poll while it is on
  const firewall = createFirewallMonitor({
    platform: process.platform,
    run: runPowerShell,
    exe: process.execPath,
    target: () => {
      const url = server?.lanUrl()
      // the LAN address is in the URL; the port is the one bound (a URL leaves out 80 and 443)
      return url && server ? { ip: new URL(url).hostname, port: server.port } : null
    },
    onChange: () => server?.broadcastStatus()
  })
  const persistent = openPersistentStore({
    file: stateFile,
    ref,
    costs: initialSettings.costs,
    debounceMs: SAVE_DEBOUNCE_MS,
    onHealth: (health) => {
      if (health.saveError) console.error(`BCA: ${health.saveError}`)
      if (health.historyError) console.error(`BCA: ${health.historyError}`)
      server?.broadcastStatus()
    }
  })
  const { store } = persistent
  for (const problem of [persistent.health.saveError, persistent.health.warning]) if (problem) console.error(`BCA: ${problem}`)

  // the hotkey reads like a client's read.request: it captures at once and its shot waits its turn to be read (LCC-R1),
  // the result sent to every client. On Windows it
  // is watched by polling the key state (it fires with the game focused); elsewhere, or if that cannot load, it is a
  // globalShortcut (keyStateHotkey.ts)
  const requestRead = (): void => void server?.requestRead()
  const hotkey = createKeyStateHotkey(requestRead, {
    loadKeyState: () => loadWin32KeyState(),
    fallback: () => createHotkey(requestRead),
    log: (message) => console.error(`BCA: ${message}`)
  })
  // AUTO-SCAN ON CONTRACT ACCEPT: the same read, after a live hauling accept; silent without a contract crop
  const autoScan = createAutoScan({
    enabled: () => controller.settings.capture.autoScanOnAccept,
    hasCrop: () => controller.settings.capture.crop !== null,
    read: () => server?.requestRead() ?? Promise.resolve()
  })
  let registeredHotkey = initialSettings.capture.hotkey

  // the in-game overlay (design §5): its runtime lives here, the window follows it and every client gets it. Disabled
  // means no window and no overlay hotkeys watched
  let overlayRuntime = OVERLAY_START
  let foreground: Foreground | null = null
  try {
    foreground = loadWin32Foreground()
  } catch (e) {
    console.error(`BCA: the overlay cannot give focus back to the game (${errorText(e).split('\n')[0]}): after edit mode, click the game`)
  }
  const overlayWindow = createOverlayWindow({
    url: () => new URL('/overlay', windowUrl()).toString(),
    displayId: () => controller.settings.capture.displayId,
    foreground,
    onBlur: () => dispatchOverlay({ type: 'blur' }),
    onError: (what, e) => logError(what)(e),
    onContents: (wc) => crashLog?.watchContents('overlay', wc)
  })
  function dispatchOverlay(e: OverlayEvent): void {
    if (!overlayAccepts(controller.settings.overlay.enabled, e)) return
    const next = overlayReduce(overlayRuntime, e)
    if (next === overlayRuntime) return
    overlayRuntime = next
    overlayWindow.apply(controller.settings.overlay.enabled, overlayRuntime)
    server?.broadcastOverlay()
  }
  const overlayHotkeys = createOverlayHotkeys((action) => dispatchOverlay({ type: 'key', action }), {
    loadKeyState: () => loadWin32KeyState(),
    fallback: (onPress) => createHotkey(onPress),
    log: (message) => console.error(`BCA: ${message}`)
  })
  /** what the overlay hotkeys were last armed with; a layout save (drag, size, opacity) leaves them armed as they are */
  let armedHotkeys: string | null = null
  function overlayChanged(overlay: OverlaySettings, capture: CaptureSettings): void {
    const armed = overlay.enabled ? JSON.stringify([overlay.hotkeys, capture.hotkey]) : 'off'
    if (armed !== armedHotkeys) {
      armedHotkeys = armed
      overlayHotkeys.set(overlay.enabled ? overlay.hotkeys : null, [capture.hotkey])
    }
    if (!overlay.enabled) dispatchOverlay({ type: 'disabled' })
    overlayWindow.apply(overlay.enabled, overlayRuntime)
  }

  let installs: DetectedInstall[] = []
  let pipeline: LogPipeline | null = null

  // flight data: the game's local telemetry service (off unless the owner turns it on) and what Game.log says. Frames
  // go to the clients that subscribed (server.telemetryFrame), paced per client
  const live = createLiveFrame()
  const recordFile = process.env['BCA_FLIGHT_RECORD']
  const recorder = recordFile ? createRecorder(recordFile) : null
  // FLIGHT SOUNDS play in this PC's window, whichever client pressed (spec §9)
  const flightSound = (sound: FlightSound): void => {
    if (controller.settings.flight.sounds) server?.flightSound(sound)
  }
  // the telemetry passphrase (Star Citizen SDK): the one the owner pasted, else the game profile's under the channel
  // folder of the Game.log BCA reads; read again before each connection attempt, so a Regenerate is picked up
  let currentLogPath: string | null = null
  const passphrase = createPassphraseSource({ manual: () => secrets.get('telemetry'), channelRoot: () => channelRootOf(currentLogPath) })
  // the owner's presses to the game (spec §5.6): only through the gate, only to the port the stream is live on
  const actions = createActionGate({
    trigger: (action, holdMs) => {
      const port = telemetry.status.port
      return port === null ? Promise.resolve('NO PORT') : triggerGameAction(port, passphrase.current(), action, holdMs)
    },
    listActions: () => {
      const port = telemetry.status.port
      return port === null ? Promise.resolve(null) : listTriggerableActions(port, passphrase.current())
    },
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t),
    onChange: () => server?.flightChanged(),
    onSound: flightSound
  })
  // the list is asked for once per live connection, a drop or the setting turned off cancels, a new warning chimes
  const actionWiring = createActionWiring(actions, {
    onWarning: () => flightSound('warning'),
    onError: logError('asking the game for its actions failed')
  })
  // what the owner would otherwise enter by hand: the cargo ship they pilot and the place they are at, once each holds
  const facts = createGameFacts(ref)
  const gameFacts = (frame: TelemetryFrame): void => {
    try {
      const { ship, place } = facts.frame(frame, Date.now())
      // switching ship clears the hold's placements: only when nothing is placed on the ship BCA has now
      const state = store.state
      if (ship !== null && ship !== state.shipName && (state.shipName === null || Object.keys(state.boxPlacements).length === 0)) {
        store.dispatchSettled([{ type: 'ship.select', origin: 'log', name: ship }])
      }
      if (place !== null) pipeline?.gameLocation(place, new Date().toISOString())
    } catch (e) {
      logError('taking the ship or place from the telemetry failed')(e)
    }
  }
  const telemetry = createTelemetryReader({
    passphrase: () => passphrase.current(),
    onFrame: (frame) => {
      gameFacts(frame)
      live.frame(frame)
      const shown = live.current()
      actionWiring.frame(shown)
      if (speedsChanged()) server?.flightChanged()
      server?.telemetryFrame()
    },
    onStatus: (status) => {
      if (status.state !== 'connected' && status.state !== 'schema-mismatch') facts.reset()
      live.status(status.state)
      actionWiring.status(status.state)
      speedsChanged() // a dropped stream loses the telemetry ship: the log's ship, or none, goes with the status
      server?.flightChanged()
      // subscribers get null the moment the stream drops
      server?.telemetryFrame()
    },
    onRaw: recorder ? (bytes) => recorder.write(bytes) : undefined
  })
  // what the current log pipeline last reported; kept here because a new pipeline reports during its own start, before `pipeline` is assigned
  let logFlight: LogFlightState = initialLogFlight()
  // the current ship's speeds (the dial's scale), from the telemetry class first, then the log's; rematched after every
  // frame, status change and log update, and broadcast only when the ship is another: never per frame
  const speeds = createFlightSpeeds(ref.shipSpeeds)
  const speedsChanged = (): boolean => speeds.update(live.current()?.ship?.className ?? null, logFlight.shipClass)
  const flightView = (): FlightView => ({
    telemetry: telemetry.status,
    passphrase: { ...passphrase.view(), unreadable: secrets.unreadable('telemetry') },
    log: logFlight,
    speeds: speeds.current(),
    actions: actions.view(controller.settings.flight.allowActions)
  })
  const hudFrame = (): HudFrame | null => live.current()

  const controller = createSettingsController(initialSettings, {
    save: (s) => (opened.writable ? saveSettings(settingsFile, s) : Promise.reject(new Error(opened.error ?? 'settings not saved'))),
    setCosts: (costs) => store.setCosts(costs),
    restartLog: () => startLog(),
    restartServer: async () => {
      const before = server!.port
      try {
        await server!.restart()
      } finally {
        // LAN on or off, another port, or back on the previous address: the firewall is checked for what is bound now
        void firewall.check()
      }
      // a new port (the owner's, or a free one when the configured port is busy) takes this PC's window along
      if (server!.port !== before) followServerPort()
    },
    captureChanged: (capture) => {
      if (capture.hotkey !== registeredHotkey) {
        registeredHotkey = capture.hotkey
        if (hotkey.set(capture.hotkey) !== null) console.error(`BCA: ${hotkey.error}`)
      }
      // the overlay window covers the capture display: made again over a new one (overlayWindow.apply compares)
      overlayWindow.apply(controller.settings.overlay.enabled, overlayRuntime)
      server?.broadcastStatus()
    },
    overlayChanged,
    flightChanged: (flight) => {
      // actions turned off: what is queued is dropped and pending clears before anything else happens
      actionWiring.allowActions(flight.allowActions)
      try {
        if (flight.telemetry) telemetry.start()
        else telemetry.stop()
      } catch (e) {
        logError('switching the telemetry reader failed')(e)
      }
      server?.flightChanged()
      server?.telemetryFrame() // second screens get the readings, or null, as SHOW TELEMETRY ON SECOND SCREENS now says
    },
    setKey: (provider, key) => secrets.set(provider, key),
    clearKey: (provider) => secrets.clear(provider),
    setPassphrase: async (text) => {
      await secrets.set('telemetry', text)
      telemetry.passphraseChanged()
      server?.flightChanged()
    },
    clearPassphrase: async () => {
      await secrets.clear('telemetry')
      telemetry.passphraseChanged()
      server?.flightChanged()
    },
    broadcastStatus: () => server?.broadcastStatus()
  })

  const readerSettings = () => controller.settings.reader
  const ocrModelDir = resourcePath('ocr')
  const ocr = createOcrThread({ workerFile: resourcePath('app.asar', 'out', 'main', 'ocrWorker.js'), modelDir: ocrModelDir })
  // the freight probe and the contract read's OCR share the last image's lines (one OCR pass per crop)
  const lastOcr = rememberLastOcr(decodeBitmap, ocr.recognize)
  const freightTemplates = createFreightTemplateStore(join(userData, 'freight-templates.json'))
  const readDeps: OrchestratorDeps = {
    engines: {
      claude: createClaudeReader({ secrets, settings: readerSettings }),
      openai: createOpenAIReader({ secrets, settings: readerSettings }),
      paddle: createPaddleReader({ modelDir: ocrModelDir, decode: lastOcr.decode, recognize: lastOcr.recognize })
    },
    provider: () => controller.settings.reader.provider,
    ref,
    state: () => store.state,
    // reader errors carry only scrubbed messages
    onEngineError: (engine, e) => console.error(`BCA: ${engine} read failed: ${describe(e)}`),
    prepareAiImage: (png) => fitForAi(png, nativeCodec)
  }
  const capturesDir = join(userData, 'captures')
  const captures = createCaptureStore({ dir: capturesDir, enabled: () => controller.settings.capture.storeCaptures })

  /** the game screen's crops, taken by captureShot and read later by readShot */
  type Shot = { contract: Buffer | null; freight: Buffer | null }

  /** Takes the game screen's crops at once; reading them waits its turn in the server's read queue. */
  async function captureShot(): Promise<{ shot: Shot } | { error: string }> {
    try {
      const shot = await captureCrops(controller.settings, (event, detail) => crashLog?.log(event, detail))
      return 'error' in shot ? shot : { shot }
    } catch (e) {
      logError('capturing the game screen failed')(e)
      return { error: READ_FAILED }
    }
  }

  /**
   * Reads one shot: a FREIGHT MANAGER terminal as freight (Polish 2 §4), else the contract, and stores the capture
   * before returning (so a thumbnail asked for when the result arrives finds its file). Anything thrown is logged
   * here and clients only see READ FAILED.
   */
  async function readShot(shot: Shot): Promise<ReadOutcome> {
    try {
      const result = await scanScreen(shot, {
        readContract: (png) => readContract(png, readDeps),
        decode: lastOcr.decode,
        // the strip check and the freight read run in the OCR worker; a contract screen's lines serve its OCR read
        recognizeStrip: ocr.recognizeStrip,
        scanFreight: ocr.scanFreight,
        prime: lastOcr.prime,
        ocrAvailable: () => Object.values(OCR_FILES).every((f) => existsSync(join(ocrModelDir, f))),
        templates: freightTemplates,
        provider: readDeps.provider,
        onFreightError: logError('reading the freight terminal failed')
      })
      const png = result.freight ? (shot.freight ?? shot.contract) : shot.contract
      if (png) await captures.save(png, result).catch(logError('saving the capture failed'))
      return { result }
    } catch (e) {
      logError('reading the contract failed')(e)
      return { result: failedRead(READ_FAILED, readDeps), error: READ_FAILED }
    }
  }

  function startLog(): void {
    pipeline?.stop()
    logFlight = initialLogFlight()
    telemetry.setBuild(null) // the previous log's game build is not this log's
    const { logPath, channel } = controller.settings
    const path = logPath ?? installs.find((i) => i.channel === channel)?.logPath ?? null
    currentLogPath = path
    telemetry.passphraseChanged() // another channel folder may hold the passphrase
    pipeline = startLogPipeline({
      store,
      path,
      onStatus: () => server?.broadcastStatus(),
      autoConfirm: () => controller.settings.logConfirm === 'automatic',
      qt: qtLearner,
      onLiveAcceptedHauling: () => autoScan.accepted(),
      // only the route's next stop: the plan lists the stop the owner is at first, so that is the only stop whose work
      // a confirmation can move past (and hold)
      // the view gets every automatic batch (one undo entry each), even when the work around it cannot be read
      onAutoBatch: (plan) => {
        let before: StopWork | null = null
        let after: StopWork | null = null
        try {
          before = stopWork(plan)
          after = before
          after = stopWork(store.plan)
        } finally {
          view.afterAuto(before, after, new Date().toISOString())
        }
      },
      onLiveArrival: (s) => view.arrived(s),
      onSignalError: logError('updating the shared view from the game log failed'),
      onTelemetryInfo: (info) => {
        if (info.port !== undefined) telemetry.setPort(info.port)
        if (info.build !== undefined) telemetry.setBuild(info.build)
      },
      onLogFlight: (state) => {
        logFlight = state
        speedsChanged()
        server?.flightChanged()
      }
    })
    speedsChanged() // the new log starts with no ship (or already named one during its start)
    server?.flightChanged() // a log that cannot be opened reports nothing: the clients still drop the old state
    // once per install, in the background: the QT times of the log backups next to the live log (fix round 1)
    if (path !== null && !qtSeeding) {
      qtSeeding = true
      seedQtFromBackups({ dir: join(dirname(path), 'logbackups'), ref, store: qtStore, onChange: () => server?.broadcastStatus() })
        .catch(logError('learning QT times from the log backups failed'))
        .finally(() => (qtSeeding = false))
    }
  }

  // GitHub Releases updates: they download by themselves and install when BCA quits; only the owner's
  // update.install message (this PC only) restarts the app earlier
  const updater = createUpdater({
    autoUpdater,
    isPackaged: app.isPackaged,
    enabled: () => controller.settings.updates.enabled,
    onChange: () => server?.broadcastStatus(),
    // the installer starts as soon as quitAndInstall runs: what the quit handler saves is saved first
    beforeInstall: () => persistent.flush(),
    log: (what, e) => logError(what)(e)
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  /** this PC's window: the core server's page on whichever port it bound (a busy port never stops BCA) */
  const windowUrl = (): string => devUrl ?? `http://127.0.0.1:${server!.port}/`
  /**
   * a PC window's page, marked with its storage slot (`?window=N`; the main window is 1). The page passes it to its
   * socket: the server names the window by it and plays sounds in the main window only (ruling N6)
   */
  const slotUrl = (slot: number): string => {
    const url = new URL(windowUrl())
    url.searchParams.set('window', String(slot))
    return url.toString()
  }
  function followServerPort(): void {
    if (!devUrl) {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(slotUrl(MAIN_SLOT)).catch(logError('reloading the window failed'))
      for (const [win, slot] of extraWindows) if (!win.isDestroyed()) win.loadURL(slotUrl(slot)).catch(logError('reloading the window failed'))
    }
    // the overlay window loads its page again from the new port
    overlayWindow.apply(controller.settings.overlay.enabled, overlayRuntime)
  }
  // the reads reported before (REPORT READ) are listed in the status from the start
  await captures.load().catch(logError('reading the read reports failed'))
  server = await startServer({
    startedAt,
    store,
    ref,
    settings: () => controller.settings,
    staticDir: resourcePath('app.asar', 'out', 'renderer'),
    onSettings: (patch) => controller.apply(patch),
    onResync: () => pipeline?.resync(),
    getLogStatus: () => pipeline?.status ?? { connected: false, path: null },
    getInstalls: () => installs,
    onCapturePreview: () => capturePreview(controller.settings.capture, (event, detail) => crashLog?.log(event, detail)),
    onCapture: captureShot,
    onReadShot: (shot) => readShot(shot as Shot),
    captureFile: (id) => captures.file(id),
    onReadReport: (readId, contractId) => captures.report(readId, contractId, new Date().toISOString()),
    getReportedReads: () => captures.reported(),
    onOpenCapturesFolder: async () => {
      await mkdir(capturesDir, { recursive: true })
      // shell.openPath resolves with an error text, empty when the folder opened
      const error = await shell.openPath(capturesDir)
      if (error) throw new Error(error)
    },
    onFreightTeach: (readId, tile, size) => freightTemplates.teach(readId, tile, size),
    onFreightForget: (size) => freightTemplates.forget(size),
    getTaughtSizes: () => freightTemplates.counts(),
    getHotkeyError: () => hotkey.error,
    getUpdateStatus: () => updater.status,
    onUpdateInstall: () => updater.install(),
    onUpdateCheck: () => updater.checkNow(),
    appVersion: app.getVersion(),
    getQt: () => (ref.qtDefaults ? qtStore.view(ref.qtDefaults) : null),
    readNotices: () =>
      loadNotices({
        notices: resourcePath('THIRD_PARTY_NOTICES.md'),
        license: resourcePath('LICENSE'),
        // emitted by the renderer build (scripts/bundledLicenses.ts)
        list: resourcePath('app.asar', 'out', 'renderer', 'notices', 'bundled-licenses.txt')
      }),
    getKeyStatus: () => keyStatus(secrets),
    getKeysUnreadable: () => keysUnreadable(secrets),
    getLanError: () => controller.lanError,
    getFirewall: () => firewall.status,
    onFirewallFix: () => firewall.fix(),
    view,
    flight: {
      view: flightView,
      frame: hudFrame,
      action: (req) => actions.press(req, controller.settings.flight.allowActions, live.current()),
      actionLog: () => actions.log()
    },
    logError: (what, e) => logError(what)(e),
    overlay: {
      runtime: () => overlayRuntime,
      event: dispatchOverlay
    },
    // the ship hologram: FleetYards models and cargo grids cached in userData/holo (one request to FleetYards at a
    // time between them), the calibration with the user's override
    holo: createHoloRoutes({
      calibration: createHoloCalibrationStore({
        shippedFile: resourcePath('data', 'reference', 'holo-calibration.json'),
        overrideFile: join(userData, 'holo-calibration.json')
      }),
      models: createHoloModels({ dir: join(userData, 'holo'), serial: fleetyards }),
      grids: createHoloGrids({ dir: join(userData, 'holo'), serial: fleetyards }),
      holdData: ref.holdData
    }),
    // the CA lives in userData/tls (its key encrypted by the OS); opened the first time LAN HTTPS is needed
    openTls: () => openTls({ dir: userData, safeStorage, interfaces: networkInterfaces }),
    getNotices: () => ({
      stateError: persistent.health.saveError,
      warnings: [persistent.health.warning, persistent.health.historyError, opened.error, secrets.warning].filter((w): w is string => w !== null)
    }),
    allowedOrigins: devUrl ? [new URL(devUrl).origin] : [],
    onOpenWindow: () => openExtraWindow(),
    devices
  })
  if (hotkey.set(controller.settings.capture.hotkey) !== null) console.error(`BCA: ${hotkey.error}`)
  void firewall.check()
  updater.start()
  if (controller.settings.flight.telemetry) telemetry.start()
  console.log(`BCA: core server listening on http://127.0.0.1:${server.port}/`)
  overlayChanged(controller.settings.overlay, controller.settings.capture)

  /** this PC's window; closing it closes the overlay too, so BCA quits as before (window-all-closed) */
  const openMainWindow = (): BrowserWindow => {
    const win = createWindow(slotUrl(MAIN_SLOT), undefined, (wc) => crashLog?.watchContents('main', wc))
    win.on('closed', () => {
      // edit mode ends with the window (blur first, while the overlay window still exists: a later activate opens it
      // playing), then the window goes so window-all-closed can quit BCA
      dispatchOverlay({ type: 'blur' })
      overlayWindow.dispose()
      // closing BCA here stops every screen: NEW WINDOW's windows go with it
      for (const extra of extraWindows.keys()) if (!extra.isDestroyed()) extra.close()
    })
    return win
  }
  /**
   * NEW WINDOW: another window on the same page, never `mainWindow` (quitting and restarting follow that one). Each
   * takes the lowest free slot, whose storage it reuses, so WINDOW 2 opens where WINDOW 2 was
   */
  function openExtraWindow(): void {
    const used = new Set(extraWindows.values())
    let slot = MAIN_SLOT + 1
    while (used.has(slot)) slot++
    const win = createWindow(slotUrl(slot), `persist:bca-window-${slot}`, (wc) => crashLog?.watchContents(`window-${slot}`, wc))
    extraWindows.set(win, slot)
    win.on('closed', () => extraWindows.delete(win))
  }
  mainWindow = openMainWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length > 0) return
    mainWindow = openMainWindow()
    overlayWindow.apply(controller.settings.overlay.enabled, overlayRuntime)
  })

  // A configured path needs no detection; otherwise the log starts once the (slow) scan finishes
  // and status reports no installs until then.
  if (controller.settings.logPath !== null) startLog()
  void detectInstalls()
    .catch((e) => {
      logError('install detection failed')(e)
      return []
    })
    .then((found) => {
      installs = found
      // an auto-resolved path may now exist; a manual path is unaffected
      if (controller.settings.logPath === null) startLog()
      server?.broadcastStatus()
    })

  let quitting = false
  app.on('before-quit', (e) => {
    if (quitting) return
    e.preventDefault()
    quitting = true
    updater.stop()
    pipeline?.stop()
    telemetry.stop()
    void recorder?.close()
    autoScan.dispose()
    hotkey.dispose()
    overlayHotkeys.dispose()
    overlayWindow.dispose()
    firewall.dispose()
    persistent.stop()
    void (server?.close() ?? Promise.resolve())
      .catch(logError('closing the server failed'))
      .then(() => persistent.flush())
      .catch(logError('saving state failed'))
      .then(() => devices.flush())
      .catch(logError('saving the paired devices failed'))
      // a read in progress may finish first (a few seconds at most): stopping the worker mid-inference can crash
      // the process, which is harmless now that the state is saved
      .then(() => ocr.close())
      .then(({ abandonedReads }) => {
        if (abandonedReads > 0) console.error(`BCA: quitting with ${abandonedReads} OCR read(s) still running`)
      })
      .catch(logError('stopping the OCR worker failed'))
      .finally(() => app.quit())
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // crash dumps stay on this PC (Electron's crashDumps folder in userData); nothing is ever uploaded
  crashReporter.start({ uploadToServer: false })
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  main().catch((e) => {
    console.error('BCA: startup failed:', e)
    crashLog?.log('startup-failed', { message: firstLine(e) })
    dialog.showErrorBox('BCA could not start', errorText(e))
    app.exit(1)
  })
}
