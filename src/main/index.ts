import { join } from 'node:path'
import {
  app,
  BrowserWindow,
  crashReporter,
  dialog,
  nativeTheme,
  type RenderProcessGoneDetails
} from 'electron'
import { optimizer } from '@electron-toolkit/utils'
import log from 'electron-log/main'
import {
  APP_DISPLAY_NAME,
  APP_PRODUCT_NAME,
  initializeAppPaths,
  type AppPaths
} from './services/app-paths'
import { ConfigStore } from './services/config-store'
import { getAppInfo } from './services/app-info'
import { writeCrashNotice, detectStartupCrash } from './services/crash-tracker'
import { DiagnosticsService } from './services/diagnostics'
import { DatabaseService } from './services/database'
import { LibraryRepository } from './services/library-repository'
import { LibraryService } from './services/library-service'
import { LyricsService } from './services/lyrics-service'
import { PlaybackService } from './services/playback-service'
import { PlaylistRepository } from './services/playlist-repository'
import { PlaylistService } from './services/playlist-service'
import { QueueRepository } from './services/queue-repository'
import { resolveEngineBinaryPath } from './services/engine-binary'
import { initializeLogging } from './services/logger'
import { OpenRequestController } from './services/open-requests'
import { parseOpenRequestArgs } from './services/open-request-args'
import { TrayService } from './services/tray'
import { resolveStartupLanguage, startupErrorMessage } from './services/startup-messages'
import { registerIpcHandlers } from './ipc/register'
import { configureSessionSecurity } from './security/session'
import { installOfflineSwitches } from './security/network-guard'
import { createMainWindow } from './window'
import iconPath from '../../resources/icon.png?asset'

let database: DatabaseService | null = null
let configStore: ConfigStore | null = null
let libraryService: LibraryService | null = null
let playbackService: PlaybackService | null = null
let trayService: TrayService | null = null
let quitting = false

const openRequests = new OpenRequestController()

app.setName(APP_DISPLAY_NAME)
installOfflineSwitches(app.commandLine)
if (app.isPackaged) {
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE localhost')
  // The player uses almost no 2D canvas; keeping rasterization in-process and
  // software-only saves a measurable amount of memory on the idle shell.
  app.commandLine.appendSwitch('disable-oop-rasterization')
  app.commandLine.appendSwitch('disable-accelerated-2d-canvas')
}

let appPaths: AppPaths | null = null
let pathInitializationError: unknown = null
try {
  appPaths = initializeAppPaths()
} catch (error) {
  pathInitializationError = error
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

if (gotSingleInstanceLock && appPaths) {
  try {
    crashReporter.start({
      productName: APP_PRODUCT_NAME,
      uploadToServer: false,
      compress: true
    })
  } catch (error) {
    console.error('Failed to start crash reporter', error)
  }
}

function handleRendererCrash(details: RenderProcessGoneDetails): void {
  if (quitting || details.reason === 'clean-exit') return
  log.error('Renderer process gone', details)
  if (!appPaths) return
  try {
    writeCrashNotice(appPaths, {
      source: 'renderer',
      reason: String(details.reason),
      exitCode: details.exitCode
    })
  } catch (error) {
    log.warn('Failed to write renderer crash notice', error)
  }
}

function showMainWindow(): void {
  const existing = BrowserWindow.getAllWindows().find((window) => !window.isDestroyed())
  if (existing) {
    if (existing.isMinimized()) {
      existing.restore()
    }
    existing.show()
    existing.focus()
    if (process.platform === 'darwin') {
      app.focus({ steal: true })
    }
    return
  }

  if (!app.isReady() || !configStore) {
    return
  }
  const window = createMainWindow(configStore, {
    isQuitting: () => quitting,
    onRendererProcessGone: handleRendererCrash
  })
  openRequests.attach(window)
  if (process.platform === 'darwin') {
    app.focus({ steal: true })
  }
}

function queueOpenRequestFromCommandLine(commandLine: string[], workingDirectory: string): void {
  const request = parseOpenRequestArgs(commandLine, workingDirectory, process.defaultApp)
  if (request) {
    openRequests.push(request.paths, request.action)
  }
}

app.on('browser-window-created', (_event, window) => {
  optimizer.watchWindowShortcuts(window)
})

app.on('second-instance', (_event, commandLine, workingDirectory) => {
  if (!gotSingleInstanceLock) {
    return
  }
  showMainWindow()
  queueOpenRequestFromCommandLine(commandLine, workingDirectory)
})

app.on('open-file', (event, filePath) => {
  event.preventDefault()
  if (!gotSingleInstanceLock) {
    return
  }
  showMainWindow()
  if (filePath) {
    openRequests.push([filePath], 'play')
  }
})

app.on('child-process-gone', (_event, details) => {
  if (!gotSingleInstanceLock || quitting || details.reason === 'clean-exit') return
  log.error('Child process gone', details)
  if (!appPaths) return
  try {
    writeCrashNotice(appPaths, {
      source: 'child',
      reason: String(details.reason),
      processType: String(details.type),
      exitCode: details.exitCode
    })
  } catch (error) {
    log.warn('Failed to write child process crash notice', error)
  }
})

app.on('activate', () => {
  if (gotSingleInstanceLock) {
    showMainWindow()
  }
})

app.on('before-quit', (event) => {
  if (quitting) {
    return
  }
  quitting = true
  trayService?.dispose()
  trayService = null
  libraryService?.dispose()
  libraryService = null

  const activePlayback = playbackService
  if (!activePlayback) {
    return
  }

  event.preventDefault()
  void activePlayback
    .shutdown()
    .catch((error: unknown) => {
      log.warn('Failed to shut down playback service', error)
    })
    .finally(() => {
      playbackService = null
      app.quit()
    })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// Close SQLite only after every renderer window has gone. Closing it during
// before-quit can race with in-flight library IPC calls and surface confusing
// "The database connection is not open" errors while the app is shutting down.
app.on('will-quit', () => {
  database?.close()
  database = null
})

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) {
    return
  }
  if (pathInitializationError || !appPaths) {
    log.error('Application paths initialization failed', pathInitializationError)
    const startup = startupErrorMessage('paths', resolveStartupLanguage(app.getLocale()))
    dialog.showErrorBox(startup.title, startup.message)
    app.quit()
    return
  }

  try {
    app.setAppUserModelId('com.biuplayer.app')
    if (process.platform === 'darwin' && !app.isPackaged) {
      app.dock?.setIcon(iconPath)
    }
    configureSessionSecurity()
    initializeLogging(appPaths)

    const diagnosticsService = new DiagnosticsService({
      paths: appPaths,
      getAppInfo: () => getAppInfo(appPaths)
    })
    const crashNotice = detectStartupCrash(appPaths)
    if (crashNotice) {
      log.warn('Previous session ended unexpectedly', crashNotice)
    }
    diagnosticsService.initializeCrashNotice(crashNotice)

    const activeConfigStore = new ConfigStore(appPaths.configFile, (issue) => {
      log.warn('Invalid config value; fallback applied', issue)
    })
    configStore = activeConfigStore
    if (activeConfigStore.recoveredFromCorruption) {
      log.warn('Recovered from an unreadable config file; defaults were restored.')
    }

    const databaseService = new DatabaseService(appPaths.databaseFile)
    database = databaseService
    if (databaseService.quarantinedFile) {
      log.warn(`Database was unreadable and quarantined at ${databaseService.quarantinedFile}`)
    }
    if (databaseService.legacyFile) {
      log.warn(
        `Database used an incompatible legacy schema and was moved to ${databaseService.legacyFile}; starting with an empty library.`
      )
    }

    const workerPath = app.isPackaged
      ? join(process.resourcesPath, 'app.asar.unpacked', 'out', 'main', 'scanner.js')
      : join(__dirname, 'scanner.js')
    const activeLibraryService = new LibraryService(
      new LibraryRepository(databaseService.getDb()),
      {
        workerPath,
        getExcludeHidden: () => activeConfigStore.get().library.excludeHidden,
        getExcludeDirectories: () => activeConfigStore.get().library.excludeDirectories
      }
    )
    libraryService = activeLibraryService
    const activeLyricsService = new LyricsService((trackId) =>
      activeLibraryService.getTrack(trackId)
    )
    const activePlaylistService = new PlaylistService(
      new PlaylistRepository(databaseService.getDb())
    )

    const engineBinaryPath = resolveEngineBinaryPath({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath()
    })
    const activePlaybackService = new PlaybackService(
      activeConfigStore,
      activeLibraryService,
      activePlaylistService,
      new QueueRepository(databaseService.getDb()),
      engineBinaryPath
    )
    playbackService = activePlaybackService

    nativeTheme.themeSource = activeConfigStore.get().theme
    registerIpcHandlers({
      configStore: activeConfigStore,
      appPaths,
      libraryService: activeLibraryService,
      lyricsService: activeLyricsService,
      playbackService: activePlaybackService,
      playlistService: activePlaylistService,
      openRequests,
      diagnosticsService
    })

    const window = createMainWindow(activeConfigStore, {
      isQuitting: () => quitting,
      onRendererProcessGone: handleRendererCrash,
      startHidden: process.argv.includes('--hidden')
    })
    openRequests.attach(window)
    trayService = new TrayService({
      configStore: activeConfigStore,
      playback: activePlaybackService,
      showWindow: () => showMainWindow(),
      quit: () => app.quit()
    })
    queueOpenRequestFromCommandLine(process.argv, process.cwd())
  } catch (error) {
    log.error('Application bootstrap failed', error)
    const startup = startupErrorMessage(
      'bootstrap',
      configStore?.get().language ?? resolveStartupLanguage(app.getLocale())
    )
    dialog.showErrorBox(startup.title, startup.message)
    app.quit()
  }
})
