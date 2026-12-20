import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { BiuApi } from '@shared/api'
import { IPC } from '@shared/ipc'
import type {
  AppConfig,
  AppInfo,
  AppOpenRequest,
  DeepPartial,
  PlaybackMode,
  WindowState
} from '@shared/types'
import type {
  LibraryDirectory,
  LibraryGroup,
  LibraryGroupView,
  LibraryImportResult,
  LibrarySummary,
  ScanProgress,
  TrackListResult,
  TrackQuery
} from '@shared/library'
import type { PlaybackQueue, PlaybackState, QueuePlacement } from '@shared/playback'
import type {
  CrashNotice,
  DiagnosticsExportOptions,
  DiagnosticsExportResult
} from '@shared/diagnostics'
import type { EngineDeviceChanged, EngineDeviceList } from '@shared/engine'
import type { LyricsResult } from '@shared/lyrics'
import type {
  PlaylistAddResult,
  PlaylistItemOrder,
  PlaylistQuery,
  PlaylistRestoreItem,
  PlaylistResult,
  PlaylistSummary,
  PlaylistTrackQuery
} from '@shared/playlist'

const api: BiuApi = {
  app: {
    getInfo: () => ipcRenderer.invoke(IPC.appInfo) as Promise<AppInfo>,
    markRendererReady: () => ipcRenderer.invoke(IPC.appRendererReady) as Promise<void>,
    acknowledgeOpenRequest: (id: number) =>
      ipcRenderer.invoke(IPC.appAcknowledgeOpenRequest, id) as Promise<void>,
    onOpenRequest: (listener: (request: AppOpenRequest) => void) => {
      const handler = (_event: IpcRendererEvent, request: AppOpenRequest): void => listener(request)
      ipcRenderer.on(IPC.appOpenRequest, handler)
      return () => ipcRenderer.removeListener(IPC.appOpenRequest, handler)
    },
    getCrashNotice: () => ipcRenderer.invoke(IPC.appGetCrashNotice) as Promise<CrashNotice | null>,
    exportDiagnostics: (options?: DiagnosticsExportOptions) =>
      ipcRenderer.invoke(IPC.appExportDiagnostics, options) as Promise<DiagnosticsExportResult>
  },
  config: {
    get: () => ipcRenderer.invoke(IPC.configGet) as Promise<AppConfig>,
    update: (patch: DeepPartial<AppConfig>) =>
      ipcRenderer.invoke(IPC.configUpdate, patch) as Promise<AppConfig>,
    onChanged: (listener: (config: AppConfig) => void) => {
      const handler = (_event: IpcRendererEvent, config: AppConfig): void => listener(config)
      ipcRenderer.on(IPC.configChanged, handler)
      return () => ipcRenderer.removeListener(IPC.configChanged, handler)
    }
  },
  window: {
    getState: () => ipcRenderer.invoke(IPC.windowState) as Promise<WindowState>,
    minimize: () => ipcRenderer.invoke(IPC.windowMinimize) as Promise<void>,
    toggleMaximize: () => ipcRenderer.invoke(IPC.windowToggleMaximize) as Promise<void>,
    close: () => ipcRenderer.invoke(IPC.windowClose) as Promise<void>,
    setAlwaysOnTop: (value: boolean) =>
      ipcRenderer.invoke(IPC.windowSetAlwaysOnTop, value) as Promise<WindowState>,
    setOpacity: (value: number) =>
      ipcRenderer.invoke(IPC.windowSetOpacity, value) as Promise<WindowState>,
    onStateChanged: (listener: (state: WindowState) => void) => {
      const handler = (_event: IpcRendererEvent, state: WindowState): void => listener(state)
      ipcRenderer.on(IPC.windowStateChanged, handler)
      return () => ipcRenderer.removeListener(IPC.windowStateChanged, handler)
    }
  },
  dialogs: {
    selectMusicFolders: () => ipcRenderer.invoke(IPC.dialogSelectMusicFolders) as Promise<string[]>,
    selectMusicFiles: () => ipcRenderer.invoke(IPC.dialogSelectMusicFiles) as Promise<string[]>
  },
  files: {
    getPathForFile: (file) =>
      webUtils.getPathForFile(file as Parameters<typeof webUtils.getPathForFile>[0])
  },
  library: {
    getDirectories: () =>
      ipcRenderer.invoke(IPC.libraryGetDirectories) as Promise<LibraryDirectory[]>,
    addDirectories: (paths: string[]) =>
      ipcRenderer.invoke(IPC.libraryAddDirectories, paths) as Promise<LibraryDirectory[]>,
    importPaths: (paths: string[]) =>
      ipcRenderer.invoke(IPC.libraryImportPaths, paths) as Promise<LibraryImportResult>,
    removeDirectory: (id: number) =>
      ipcRenderer.invoke(IPC.libraryRemoveDirectory, id) as Promise<void>,
    getSummary: () => ipcRenderer.invoke(IPC.libraryGetSummary) as Promise<LibrarySummary>,
    getProgress: () => ipcRenderer.invoke(IPC.libraryGetProgress) as Promise<ScanProgress>,
    getGroups: (view: LibraryGroupView, search: string) =>
      ipcRenderer.invoke(IPC.libraryGetGroups, view, search) as Promise<LibraryGroup[]>,
    queryTracks: (query: TrackQuery) =>
      ipcRenderer.invoke(IPC.libraryQueryTracks, query) as Promise<TrackListResult>,
    startScan: () => ipcRenderer.invoke(IPC.libraryStartScan) as Promise<ScanProgress>,
    pauseScan: () => ipcRenderer.invoke(IPC.libraryPauseScan) as Promise<ScanProgress>,
    resumeScan: () => ipcRenderer.invoke(IPC.libraryResumeScan) as Promise<ScanProgress>,
    cancelScan: () => ipcRenderer.invoke(IPC.libraryCancelScan) as Promise<ScanProgress>,
    onProgress: (listener: (progress: ScanProgress) => void) => {
      const handler = (_event: IpcRendererEvent, progress: ScanProgress): void => listener(progress)
      ipcRenderer.on(IPC.libraryProgress, handler)
      return () => ipcRenderer.removeListener(IPC.libraryProgress, handler)
    },
    onChanged: (listener: () => void) => {
      const handler = (): void => listener()
      ipcRenderer.on(IPC.libraryChanged, handler)
      return () => ipcRenderer.removeListener(IPC.libraryChanged, handler)
    }
  },
  lyrics: {
    getForTrack: (trackId: number) =>
      ipcRenderer.invoke(IPC.lyricsGetForTrack, trackId) as Promise<LyricsResult>
  },
  playlist: {
    list: () => ipcRenderer.invoke(IPC.playlistList) as Promise<PlaylistSummary[]>,
    create: (name: string) =>
      ipcRenderer.invoke(IPC.playlistCreate, name) as Promise<PlaylistSummary>,
    rename: (id: number, name: string) =>
      ipcRenderer.invoke(IPC.playlistRename, id, name) as Promise<PlaylistSummary>,
    duplicate: (id: number, name: string) =>
      ipcRenderer.invoke(IPC.playlistDuplicate, id, name) as Promise<PlaylistSummary>,
    remove: (id: number) => ipcRenderer.invoke(IPC.playlistRemove, id) as Promise<void>,
    reorder: (ids: number[]) =>
      ipcRenderer.invoke(IPC.playlistReorder, ids) as Promise<PlaylistSummary[]>,
    getItems: (query: PlaylistQuery) =>
      ipcRenderer.invoke(IPC.playlistGetItems, query) as Promise<PlaylistResult>,
    addTrackIds: (playlistId: number, trackIds: number[]) =>
      ipcRenderer.invoke(IPC.playlistAddTracks, playlistId, trackIds) as Promise<PlaylistAddResult>,
    removeItems: (playlistId: number, itemIds: number[]) =>
      ipcRenderer.invoke(IPC.playlistRemoveItems, playlistId, itemIds) as Promise<
        PlaylistRestoreItem[]
      >,
    restoreItems: (playlistId: number, items: PlaylistRestoreItem[]) =>
      ipcRenderer.invoke(IPC.playlistRestoreItems, playlistId, items) as Promise<number>,
    setItemOrder: (playlistId: number, orders: PlaylistItemOrder[]) =>
      ipcRenderer.invoke(IPC.playlistSetItemOrder, playlistId, orders) as Promise<void>,
    moveItem: (playlistId: number, itemId: number, toIndex: number) =>
      ipcRenderer.invoke(IPC.playlistMoveItem, playlistId, itemId, toIndex) as Promise<void>,
    onChanged: (listener: () => void) => {
      const handler = (): void => listener()
      ipcRenderer.on(IPC.playlistChanged, handler)
      return () => ipcRenderer.removeListener(IPC.playlistChanged, handler)
    }
  },
  playback: {
    getState: () => ipcRenderer.invoke(IPC.playbackGetState) as Promise<PlaybackState>,
    getQueue: () => ipcRenderer.invoke(IPC.playbackGetQueue) as Promise<PlaybackQueue>,
    playTrack: (trackId: number, query?: TrackQuery) =>
      ipcRenderer.invoke(IPC.playbackPlayTrack, trackId, query) as Promise<PlaybackState>,
    playTrackIds: (trackIds: number[], startTrackId?: number) =>
      ipcRenderer.invoke(
        IPC.playbackPlayTrackIds,
        trackIds,
        startTrackId
      ) as Promise<PlaybackState>,
    playPlaylistTrack: (playlistId: number, trackId: number, query?: PlaylistTrackQuery) =>
      ipcRenderer.invoke(
        IPC.playbackPlayPlaylistTrack,
        playlistId,
        trackId,
        query
      ) as Promise<PlaybackState>,
    enqueue: (trackIds: number[], placement: QueuePlacement) =>
      ipcRenderer.invoke(IPC.playbackEnqueue, trackIds, placement) as Promise<PlaybackState>,
    playQueueItem: (index: number) =>
      ipcRenderer.invoke(IPC.playbackPlayQueueItem, index) as Promise<PlaybackState>,
    removeQueueItem: (index: number) =>
      ipcRenderer.invoke(IPC.playbackRemoveQueueItem, index) as Promise<PlaybackState>,
    moveQueueItem: (fromIndex: number, toIndex: number) =>
      ipcRenderer.invoke(IPC.playbackMoveQueueItem, fromIndex, toIndex) as Promise<PlaybackState>,
    clearQueue: () => ipcRenderer.invoke(IPC.playbackClearQueue) as Promise<PlaybackState>,
    play: () => ipcRenderer.invoke(IPC.playbackPlay) as Promise<PlaybackState>,
    pause: () => ipcRenderer.invoke(IPC.playbackPause) as Promise<PlaybackState>,
    stop: () => ipcRenderer.invoke(IPC.playbackStop) as Promise<PlaybackState>,
    next: () => ipcRenderer.invoke(IPC.playbackNext) as Promise<PlaybackState>,
    previous: () => ipcRenderer.invoke(IPC.playbackPrevious) as Promise<PlaybackState>,
    seek: (positionMs: number) =>
      ipcRenderer.invoke(IPC.playbackSeek, positionMs) as Promise<PlaybackState>,
    setVolume: (volume: number) =>
      ipcRenderer.invoke(IPC.playbackSetVolume, volume) as Promise<PlaybackState>,
    setMuted: (muted: boolean) =>
      ipcRenderer.invoke(IPC.playbackSetMuted, muted) as Promise<PlaybackState>,
    setMode: (mode: PlaybackMode) =>
      ipcRenderer.invoke(IPC.playbackSetMode, mode) as Promise<PlaybackState>,
    getDevices: () => ipcRenderer.invoke(IPC.playbackGetDevices) as Promise<EngineDeviceList>,
    selectDevice: (id: string | null) =>
      ipcRenderer.invoke(IPC.playbackSelectDevice, id) as Promise<PlaybackState>,
    onStateChanged: (listener: (state: PlaybackState) => void) => {
      const handler = (_event: IpcRendererEvent, state: PlaybackState): void => listener(state)
      ipcRenderer.on(IPC.playbackStateChanged, handler)
      return () => ipcRenderer.removeListener(IPC.playbackStateChanged, handler)
    },
    onDeviceChanged: (listener: (event: EngineDeviceChanged) => void) => {
      const handler = (_event: IpcRendererEvent, event: EngineDeviceChanged): void =>
        listener(event)
      ipcRenderer.on(IPC.playbackDeviceChanged, handler)
      return () => ipcRenderer.removeListener(IPC.playbackDeviceChanged, handler)
    }
  }
}

contextBridge.exposeInMainWorld('biu', api)
