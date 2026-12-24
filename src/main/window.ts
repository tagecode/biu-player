import { is } from '@electron-toolkit/utils'
import { BrowserWindow, app, screen, shell, type RenderProcessGoneDetails } from 'electron'
import { join } from 'node:path'
import icon from '../../resources/icon.png?asset'
import { APP_DISPLAY_NAME } from './services/app-paths'
import type { ConfigStore } from './services/config-store'
import { isSafeExternalUrl, openExternalUrl } from './security/external'
import { IPC } from '@shared/ipc'
import type { WindowState } from '@shared/types'

function windowBackgroundColor(theme: 'light' | 'dark'): string {
  return theme === 'dark' ? '#141915' : '#f2ecdf'
}

export function getWindowState(window: BrowserWindow): WindowState {
  return {
    isMaximized: window.isMaximized(),
    isAlwaysOnTop: window.isAlwaysOnTop(),
    opacity: window.getOpacity()
  }
}

export function sendWindowState(window: BrowserWindow): void {
  if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
    window.webContents.send(IPC.windowStateChanged, getWindowState(window))
  }
}

function restoreBounds(config: ReturnType<ConfigStore['get']>): {
  width: number
  height: number
  x?: number
  y?: number
} {
  const { width, height, x, y } = config.window
  if (x === null || y === null) {
    return { width, height }
  }

  const candidate = { x, y, width, height }
  const isVisible = screen.getAllDisplays().some((display) => {
    const area = display.workArea
    return (
      candidate.x < area.x + area.width &&
      candidate.x + candidate.width > area.x &&
      candidate.y < area.y + area.height &&
      candidate.y + candidate.height > area.y
    )
  })

  return isVisible ? candidate : { width, height }
}

function applyConfiguredWindowState(
  window: BrowserWindow,
  config: ReturnType<ConfigStore['get']>
): void {
  window.setAlwaysOnTop(config.window.alwaysOnTop)
  try {
    window.setOpacity(config.window.opacity)
  } catch {
    // setOpacity is not supported on every Linux compositor.
  }
}

export interface CreateMainWindowOptions {
  isQuitting?: () => boolean
  onRendererProcessGone?: (details: RenderProcessGoneDetails) => void
  /** Start in the tray instead of showing the window (Windows autostart). */
  startHidden?: boolean
}

export function createMainWindow(
  configStore: ConfigStore,
  options: CreateMainWindowOptions = {}
): BrowserWindow {
  const config = configStore.get()
  const bounds = restoreBounds(config)
  const mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 640,
    minHeight: 520,
    show: false,
    frame: false,
    title: APP_DISPLAY_NAME,
    backgroundColor: windowBackgroundColor(config.theme),
    autoHideMenuBar: true,
    icon: process.platform === 'darwin' ? undefined : icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged || process.env.BIU_ENABLE_DEVTOOLS === '1'
    }
  })

  mainWindow.once('ready-to-show', () => {
    applyConfiguredWindowState(mainWindow, configStore.get())
    if (!options.startHidden) {
      mainWindow.show()
    }
  })

  mainWindow.on('maximize', () => sendWindowState(mainWindow))
  mainWindow.on('unmaximize', () => sendWindowState(mainWindow))
  mainWindow.on('enter-full-screen', () => sendWindowState(mainWindow))
  mainWindow.on('leave-full-screen', () => sendWindowState(mainWindow))

  mainWindow.on('minimize', () => {
    if (!options.isQuitting?.() && configStore.get().window.closeToTray) {
      mainWindow.hide()
    }
  })

  mainWindow.on('close', (event) => {
    const normalBounds = mainWindow.getNormalBounds()
    configStore.update({
      window: {
        width: normalBounds.width,
        height: normalBounds.height,
        x: normalBounds.x,
        y: normalBounds.y
      }
    })
    if (!options.isQuitting?.() && configStore.get().window.closeToTray) {
      event.preventDefault()
      mainWindow.hide()
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url === mainWindow.webContents.getURL()) return
    event.preventDefault()
    if (isSafeExternalUrl(url)) {
      void openExternalUrl(url)
    }
  })

  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    options.onRendererProcessGone?.(details)
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}
