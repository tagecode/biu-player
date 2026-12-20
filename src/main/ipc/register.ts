import { BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron'
import { IPC } from '@shared/ipc'
import { AUDIO_FILE_FILTER } from '@shared/library'
import type { AppConfig, DeepPartial } from '@shared/types'
import type { AppPaths } from '../services/app-paths'
import { getAppInfo } from '../services/app-info'
import type { DiagnosticsService } from '../services/diagnostics'
import type { ConfigStore } from '../services/config-store'
import type { LibraryService } from '../services/library-service'
import type { LyricsService } from '../services/lyrics-service'
import type { OpenRequestController } from '../services/open-requests'
import type { PlaybackService } from '../services/playback-service'
import type { PlaylistService } from '../services/playlist-service'
import { getWindowState, sendWindowState } from '../window'
import {
  isRecord,
  parseDeviceId,
  parseDirectoryList,
  parseFiniteNumber,
  parseGroupView,
  parseIdList,
  parseImportPaths,
  parseNonNegativeInteger,
  parsePlaybackMode,
  parsePlaylistId,
  parsePlaylistItemOrders,
  parsePlaylistName,
  parsePlaylistQuery,
  parsePlaylistRestoreItems,
  parsePlaylistTrackQuery,
  parsePositiveInteger,
  parseQueuePlacement,
  parseSearch,
  parseTrackId,
  parseTrackQuery
} from './validation'

interface IpcContext {
  configStore: ConfigStore
  appPaths: AppPaths
  libraryService: LibraryService
  lyricsService: LyricsService
  playbackService: PlaybackService
  playlistService: PlaylistService
  openRequests: OpenRequestController
  diagnosticsService: DiagnosticsService
}

function windowForSender(sender: Electron.WebContents): BrowserWindow {
  const window = BrowserWindow.fromWebContents(sender)
  if (!window) {
    throw new Error('IPC sender is not attached to a window')
  }
  return window
}

export function registerIpcHandlers({
  configStore,
  appPaths,
  libraryService,
  lyricsService,
  playbackService,
  playlistService,
  openRequests,
  diagnosticsService
}: IpcContext): void {
  ipcMain.handle(IPC.appInfo, () => getAppInfo(appPaths))

  ipcMain.handle(IPC.appGetCrashNotice, () => diagnosticsService.takeCrashNotice())

  ipcMain.handle(IPC.appExportDiagnostics, (_event, options: unknown) => {
    if (options === undefined) {
      return diagnosticsService.createBundle()
    }
    if (!isRecord(options)) {
      throw new Error('Invalid diagnostics options')
    }
    if (options.redactPaths !== undefined && typeof options.redactPaths !== 'boolean') {
      throw new Error('Invalid diagnostics redaction option')
    }
    return diagnosticsService.createBundle({
      redactPaths: options.redactPaths as boolean | undefined
    })
  })

  ipcMain.handle(IPC.appRendererReady, () => {
    openRequests.setRendererReady(true)
  })

  ipcMain.handle(IPC.appAcknowledgeOpenRequest, (_event, id: unknown) => {
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
      throw new Error('Invalid open request id')
    }
    openRequests.acknowledge(id)
  })

  ipcMain.handle(IPC.configGet, () => configStore.get())

  ipcMain.handle(IPC.configUpdate, (_event, patch: unknown) => {
    if (!isRecord(patch)) {
      throw new Error('Invalid config patch')
    }

    return configStore.update(patch as DeepPartial<AppConfig>)
  })

  ipcMain.handle(IPC.windowState, (event) => getWindowState(windowForSender(event.sender)))

  ipcMain.handle(IPC.windowMinimize, (event) => {
    windowForSender(event.sender).minimize()
  })

  ipcMain.handle(IPC.windowToggleMaximize, (event) => {
    const window = windowForSender(event.sender)
    if (window.isMaximized()) {
      window.unmaximize()
    } else {
      window.maximize()
    }
    sendWindowState(window)
  })

  ipcMain.handle(IPC.windowClose, (event) => {
    windowForSender(event.sender).close()
  })

  ipcMain.handle(IPC.windowSetAlwaysOnTop, (event, value: unknown) => {
    if (typeof value !== 'boolean') {
      throw new Error('Invalid always-on-top value')
    }
    const window = windowForSender(event.sender)
    window.setAlwaysOnTop(value)
    configStore.update({ window: { alwaysOnTop: value } })
    sendWindowState(window)
    return getWindowState(window)
  })

  ipcMain.handle(IPC.windowSetOpacity, (event, value: unknown) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error('Invalid opacity value')
    }
    const opacity = Math.min(1, Math.max(0.35, value))
    const window = windowForSender(event.sender)
    try {
      window.setOpacity(opacity)
    } catch {
      // Not supported on every Linux compositor.
    }
    configStore.update({ window: { opacity } })
    sendWindowState(window)
    return getWindowState(window)
  })

  ipcMain.handle(IPC.dialogSelectMusicFolders, async (event) => {
    const window = windowForSender(event.sender)
    const result = await dialog.showOpenDialog(window, {
      properties: ['openDirectory', 'multiSelections']
    })
    return result.canceled ? [] : result.filePaths
  })

  ipcMain.handle(IPC.dialogSelectMusicFiles, async (event) => {
    const window = windowForSender(event.sender)
    const result = await dialog.showOpenDialog(window, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: AUDIO_FILE_FILTER.name,
          extensions: [...AUDIO_FILE_FILTER.extensions]
        }
      ]
    })
    return result.canceled ? [] : result.filePaths
  })

  ipcMain.handle(IPC.libraryGetDirectories, () => libraryService.getDirectories())
  ipcMain.handle(IPC.libraryRemoveDirectory, (_event, value: unknown) => {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new Error('Invalid directory id')
    }
    libraryService.removeDirectory(value)
  })
  ipcMain.handle(IPC.libraryAddDirectories, (_event, value: unknown) =>
    libraryService.addDirectories(parseDirectoryList(value))
  )
  ipcMain.handle(IPC.libraryImportPaths, (_event, value: unknown) =>
    libraryService.importPaths(parseImportPaths(value))
  )
  ipcMain.handle(IPC.libraryGetSummary, () => libraryService.getSummary())
  ipcMain.handle(IPC.libraryGetProgress, () => libraryService.getProgress())
  ipcMain.handle(IPC.libraryGetGroups, (_event, view: unknown, search: unknown) =>
    libraryService.getGroups(parseGroupView(view), parseSearch(search))
  )
  ipcMain.handle(IPC.libraryQueryTracks, (_event, value: unknown) =>
    libraryService.queryTracks(parseTrackQuery(value))
  )
  ipcMain.handle(IPC.libraryStartScan, () => libraryService.startScan())
  ipcMain.handle(IPC.libraryPauseScan, () => libraryService.pauseScan())
  ipcMain.handle(IPC.libraryResumeScan, () => libraryService.resumeScan())
  ipcMain.handle(IPC.libraryCancelScan, () => libraryService.cancelScan())

  ipcMain.handle(IPC.lyricsGetForTrack, (_event, trackId: unknown) =>
    lyricsService.getForTrack(parseTrackId(trackId))
  )

  ipcMain.handle(IPC.playlistList, () => playlistService.list())
  ipcMain.handle(IPC.playlistCreate, (_event, name: unknown) =>
    playlistService.create(parsePlaylistName(name))
  )
  ipcMain.handle(IPC.playlistRename, (_event, id: unknown, name: unknown) =>
    playlistService.rename(parsePlaylistId(id), parsePlaylistName(name))
  )
  ipcMain.handle(IPC.playlistDuplicate, (_event, id: unknown, name: unknown) =>
    playlistService.duplicate(parsePlaylistId(id), parsePlaylistName(name))
  )
  ipcMain.handle(IPC.playlistRemove, (_event, id: unknown) =>
    playlistService.remove(parsePlaylistId(id))
  )
  ipcMain.handle(IPC.playlistReorder, (_event, ids: unknown) =>
    playlistService.reorder(parseIdList(ids, 'playlist order', 5000))
  )
  ipcMain.handle(IPC.playlistGetItems, (_event, query: unknown) =>
    playlistService.getItems(parsePlaylistQuery(query))
  )
  ipcMain.handle(IPC.playlistAddTracks, (_event, playlistId: unknown, trackIds: unknown) =>
    playlistService.addTrackIds(parsePlaylistId(playlistId), parseIdList(trackIds, 'track id list'))
  )
  ipcMain.handle(IPC.playlistRemoveItems, (_event, playlistId: unknown, itemIds: unknown) =>
    playlistService.removeItems(
      parsePlaylistId(playlistId),
      parseIdList(itemIds, 'playlist item id list')
    )
  )
  ipcMain.handle(IPC.playlistRestoreItems, (_event, playlistId: unknown, items: unknown) =>
    playlistService.restoreItems(parsePlaylistId(playlistId), parsePlaylistRestoreItems(items))
  )
  ipcMain.handle(IPC.playlistSetItemOrder, (_event, playlistId: unknown, orders: unknown) =>
    playlistService.setItemOrder(parsePlaylistId(playlistId), parsePlaylistItemOrders(orders))
  )
  ipcMain.handle(
    IPC.playlistMoveItem,
    (_event, playlistId: unknown, itemId: unknown, toIndex: unknown) =>
      playlistService.moveItem(
        parsePlaylistId(playlistId),
        parsePositiveInteger(itemId, 'playlist item id'),
        parseNonNegativeInteger(toIndex, 'playlist item index')
      )
  )

  const broadcast = (channel: string, payload?: unknown): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) {
        window.webContents.send(channel, payload)
      }
    }
  }

  libraryService.onProgress((progress) => broadcast(IPC.libraryProgress, progress))
  libraryService.onChanged(() => broadcast(IPC.libraryChanged))
  playlistService.onChanged(() => broadcast(IPC.playlistChanged))

  const applyConfig = (config: AppConfig): void => {
    nativeTheme.themeSource = config.theme
    for (const window of BrowserWindow.getAllWindows()) {
      window.setBackgroundColor(config.theme === 'dark' ? '#141915' : '#f2ecdf')
      window.setAlwaysOnTop(config.window.alwaysOnTop)
      try {
        window.setOpacity(config.window.opacity)
      } catch {
        // Not supported on every Linux compositor.
      }
      if (!window.webContents.isDestroyed()) {
        window.webContents.send(IPC.configChanged, config)
      }
      sendWindowState(window)
    }
  }
  configStore.subscribe(applyConfig)

  ipcMain.handle(IPC.playbackGetState, () => playbackService.getState())
  ipcMain.handle(IPC.playbackGetQueue, () => playbackService.getQueue())
  ipcMain.handle(IPC.playbackPlayTrack, (_event, trackId: unknown, query: unknown) =>
    playbackService.playTrack(
      parseTrackId(trackId),
      query === undefined ? undefined : parseTrackQuery(query)
    )
  )
  ipcMain.handle(IPC.playbackPlayTrackIds, (_event, trackIds: unknown, startTrackId: unknown) =>
    playbackService.playTrackIds(
      parseIdList(trackIds, 'track id list'),
      startTrackId === undefined || startTrackId === null ? undefined : parseTrackId(startTrackId)
    )
  )
  ipcMain.handle(
    IPC.playbackPlayPlaylistTrack,
    (_event, playlistId: unknown, trackId: unknown, query: unknown) =>
      playbackService.playPlaylistTrack(
        parsePlaylistId(playlistId),
        parseTrackId(trackId),
        query === undefined ? undefined : parsePlaylistTrackQuery(query)
      )
  )
  ipcMain.handle(IPC.playbackEnqueue, (_event, trackIds: unknown, placement: unknown) =>
    playbackService.enqueue(
      parseIdList(trackIds, 'track id list', 5000),
      parseQueuePlacement(placement)
    )
  )
  ipcMain.handle(IPC.playbackPlayQueueItem, (_event, index: unknown) =>
    playbackService.playQueueItem(parseNonNegativeInteger(index, 'queue index'))
  )
  ipcMain.handle(IPC.playbackRemoveQueueItem, (_event, index: unknown) =>
    playbackService.removeQueueItem(parseNonNegativeInteger(index, 'queue index'))
  )
  ipcMain.handle(IPC.playbackMoveQueueItem, (_event, fromIndex: unknown, toIndex: unknown) =>
    playbackService.moveQueueItem(
      parseNonNegativeInteger(fromIndex, 'queue index'),
      parseNonNegativeInteger(toIndex, 'queue index')
    )
  )
  ipcMain.handle(IPC.playbackClearQueue, () => playbackService.clearQueue())
  ipcMain.handle(IPC.playbackPlay, () => playbackService.play())
  ipcMain.handle(IPC.playbackPause, () => playbackService.pause())
  ipcMain.handle(IPC.playbackStop, () => playbackService.stop())
  ipcMain.handle(IPC.playbackNext, () => playbackService.next())
  ipcMain.handle(IPC.playbackPrevious, () => playbackService.previous())
  ipcMain.handle(IPC.playbackSeek, (_event, positionMs: unknown) =>
    playbackService.seek(parseFiniteNumber(positionMs, 'seek position'))
  )
  ipcMain.handle(IPC.playbackSetVolume, (_event, volume: unknown) =>
    playbackService.setVolume(parseFiniteNumber(volume, 'volume'))
  )
  ipcMain.handle(IPC.playbackSetMuted, (_event, muted: unknown) => {
    if (typeof muted !== 'boolean') {
      throw new Error('Invalid mute value')
    }
    return playbackService.setMuted(muted)
  })
  ipcMain.handle(IPC.playbackSetMode, (_event, mode: unknown) =>
    playbackService.setMode(parsePlaybackMode(mode))
  )
  ipcMain.handle(IPC.playbackGetDevices, () => playbackService.getDevices())
  ipcMain.handle(IPC.playbackSelectDevice, (_event, id: unknown) =>
    playbackService.selectDevice(parseDeviceId(id))
  )

  playbackService.onStateChanged((state) => broadcast(IPC.playbackStateChanged, state))
  playbackService.onDeviceChanged((event) => broadcast(IPC.playbackDeviceChanged, event))
}
