import { join } from 'node:path'
import { app, BrowserWindow, dialog, nativeTheme } from 'electron'
import { optimizer } from '@electron-toolkit/utils'
import log from 'electron-log/main'
import { APP_DISPLAY_NAME, initializeAppPaths, type AppPaths } from './services/app-paths'
import { ConfigStore } from './services/config-store'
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
import { createMainWindow } from './window'

let database: DatabaseService | null = null
let configStore: ConfigStore | null = null
let libraryService: LibraryService | null = null
let playbackService: PlaybackService | null = null
let trayService: TrayService | null = null
let quitting = false

const openRequests = new OpenRequestController()

app.setName(APP_DISPLAY_NAME)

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
  const window = createMainWindow(configStore, { isQuitting: () => quitting })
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
    database?.close()
    database = null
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
      database?.close()
      database = null
      app.quit()
    })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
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
    configureSessionSecurity()
    initializeLogging(appPaths)

    const activeConfigStore = new ConfigStore(appPaths.configFile)
    configStore = activeConfigStore
    if (activeConfigStore.recoveredFromCorruption) {
      log.warn('Recovered from an unreadable config file; defaults were restored.')
    }

    const databaseService = new DatabaseService(appPaths.databaseFile)
    database = databaseService
    if (databaseService.quarantinedFile) {
      log.warn(`Database was unreadable and quarantined at ${databaseService.quarantinedFile}`)
    }

    const workerPath = app.isPackaged
      ? join(process.resourcesPath, 'app.asar.unpacked', 'out', 'main', 'scanner.js')
      : join(__dirname, 'scanner.js')
    const activeLibraryService = new LibraryService(
      new LibraryRepository(databaseService.getDb()),
      {
        workerPath,
        getExcludeHidden: () => activeConfigStore.get().library.excludeHidden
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
      openRequests
    })

    const window = createMainWindow(activeConfigStore, { isQuitting: () => quitting })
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
