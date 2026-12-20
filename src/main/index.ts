import { join } from 'node:path'
import { app, BrowserWindow, dialog, nativeTheme } from 'electron'
import { optimizer } from '@electron-toolkit/utils'
import log from 'electron-log/main'
import { APP_DISPLAY_NAME, initializeAppPaths } from './services/app-paths'
import { ConfigStore } from './services/config-store'
import { DatabaseService } from './services/database'
import { LibraryRepository } from './services/library-repository'
import { LibraryService } from './services/library-service'
import { PlaybackService } from './services/playback-service'
import { PlaylistRepository } from './services/playlist-repository'
import { PlaylistService } from './services/playlist-service'
import { QueueRepository } from './services/queue-repository'
import { resolveEngineBinaryPath } from './services/engine-binary'
import { initializeLogging } from './services/logger'
import { registerIpcHandlers } from './ipc/register'
import { configureSessionSecurity } from './security/session'
import { createMainWindow } from './window'

let database: DatabaseService | null = null
let configStore: ConfigStore | null = null
let libraryService: LibraryService | null = null
let playbackService: PlaybackService | null = null
let quitting = false

app.setName(APP_DISPLAY_NAME)

app.on('browser-window-created', (_event, window) => {
  optimizer.watchWindowShortcuts(window)
})

app.on('before-quit', (event) => {
  if (quitting) {
    return
  }
  quitting = true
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
  app.setAppUserModelId('com.biuplayer.app')
  configureSessionSecurity()

  try {
    const appPaths = initializeAppPaths()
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
      playbackService: activePlaybackService,
      playlistService: activePlaylistService
    })
    createMainWindow(activeConfigStore)
  } catch (error) {
    log.error('Application bootstrap failed', error)
    dialog.showErrorBox('启动失败', '应用初始化失败，请检查数据目录是否可写。详细信息已写入日志。')
    app.quit()
    return
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && configStore) {
      createMainWindow(configStore)
    }
  })
})
