import { join } from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
import { loadReferenceData } from '../core/data/load'
import { Store } from '../core/model/store'
import type { SettingsPatch } from '../shared/protocol'
import { detectInstalls, type DetectedInstall } from './installDetect'
import { startLogPipeline, type LogPipeline } from './logPipeline'
import { debouncedSaver, loadState, saveState } from './persistence'
import { startServer, type ServerHandle } from './server'
import { applyCostsPatch, loadSettings, saveSettings, type Settings } from './settings'

const SAVE_DEBOUNCE_MS = 250
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function referenceDir(): string {
  // packaged builds ship data/reference as an extra resource next to app.asar
  return app.isPackaged ? join(process.resourcesPath, 'data', 'reference') : join(app.getAppPath(), 'data', 'reference')
}

function createWindow(url: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1024,
    minHeight: 640,
    title: 'BCA',
    backgroundColor: '#0b0e10',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  })
  // Keep the title set here instead of letting the page override it.
  win.on('page-title-updated', (e) => e.preventDefault())
  const openExternal = (target: string): void => {
    if (/^https?:\/\//i.test(target)) void shell.openExternal(target)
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
  void win.loadURL(url)
  return win
}

async function main(): Promise<void> {
  await app.whenReady()
  const userData = app.getPath('userData')
  const settingsFile = join(userData, 'settings.json')
  const stateFile = join(userData, 'state.json')
  let settings: Settings = loadSettings(settingsFile)
  const ref = loadReferenceData(referenceDir())
  const store = new Store(loadState(stateFile), ref, settings.costs)

  const saver = debouncedSaver(() => saveState(stateFile, store.state), SAVE_DEBOUNCE_MS, (e) =>
    console.error('BCA: saving state failed:', errorText(e))
  )
  store.subscribe(() => saver.schedule())

  let installs: DetectedInstall[] = []
  let pipeline: LogPipeline | null = null
  let lanError: string | null = null
  let server: ServerHandle | null = null

  const startLog = (): void => {
    pipeline?.stop()
    const path = settings.logPath ?? installs.find((i) => i.channel === settings.channel)?.logPath ?? null
    pipeline = startLogPipeline({ store, path, onStatus: () => server?.broadcastStatus() })
  }

  const setLanEnabled = async (enabled: boolean): Promise<void> => {
    const withLan = (on: boolean): Settings => ({ ...settings, lan: { ...settings.lan, enabled: on } })
    settings = withLan(enabled)
    await saveSettings(settingsFile, settings)
    try {
      await server!.restart()
      lanError = null
    } catch (e) {
      settings = withLan(!enabled)
      await saveSettings(settingsFile, settings)
      await server!.restart().catch(() => {})
      lanError = `LAN ${enabled ? 'enable' : 'disable'} failed: ${errorText(e)}`
      throw e
    }
  }

  const onSettings = async (patch: SettingsPatch): Promise<void> => {
    // validate everything before changing anything
    const costs = patch.costs !== undefined ? applyCostsPatch(settings.costs, patch.costs as unknown as Record<string, unknown>) : null
    const next: Settings = {
      ...settings,
      ...(costs && { costs }),
      ...('logPath' in patch && { logPath: patch.logPath ?? null }),
      ...(patch.channel !== undefined && { channel: patch.channel })
    }
    const logChanged = next.logPath !== settings.logPath || next.channel !== settings.channel
    settings = next
    try {
      await saveSettings(settingsFile, settings)
      if (costs) store.setCosts(costs)
      if (logChanged) startLog()
      if (patch.lanEnabled !== undefined && patch.lanEnabled !== settings.lan.enabled) await setLanEnabled(patch.lanEnabled)
    } finally {
      server?.broadcastStatus()
    }
  }

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  server = await startServer({
    store,
    ref,
    settings: () => settings,
    staticDir: join(__dirname, '../renderer'),
    onSettings,
    onResync: () => pipeline?.resync(),
    getLogStatus: () => pipeline?.status ?? { connected: false, path: null },
    getInstalls: () => installs,
    getLanError: () => lanError,
    allowedOrigins: devUrl ? [new URL(devUrl).origin] : []
  })
  console.log(`BCA: core server listening on http://127.0.0.1:${server.port}/`)

  const windowUrl = devUrl ?? `http://127.0.0.1:${server.port}/`
  createWindow(windowUrl)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(windowUrl)
  })

  // Install detection scans drives synchronously; run it after the window is up.
  installs = detectInstalls()
  startLog()
  server.broadcastStatus()

  let quitting = false
  app.on('before-quit', (e) => {
    if (quitting) return
    e.preventDefault()
    quitting = true
    pipeline?.stop()
    void saver
      .flush()
      .catch((err) => console.error('BCA: saving state failed:', errorText(err)))
      .then(() => server?.close())
      .finally(() => app.quit())
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

main().catch((e) => {
  console.error('BCA: startup failed:', e)
  app.exit(1)
})
