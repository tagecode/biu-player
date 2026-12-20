import type {
  AppConfig,
  AppInfo,
  AppOpenRequest,
  DeepPartial,
  PlaybackMode,
  WindowState
} from './types'
import type {
  LibraryDirectory,
  LibraryGroup,
  LibraryGroupView,
  LibraryImportResult,
  LibrarySummary,
  ScanProgress,
  TrackListResult,
  TrackQuery
} from './library'
import type { PlaybackQueue, PlaybackState, QueuePlacement } from './playback'
import type { CrashNotice, DiagnosticsExportOptions, DiagnosticsExportResult } from './diagnostics'
import type { EngineDeviceChanged, EngineDeviceList } from './engine'
import type { LyricsResult } from './lyrics'
import type {
  PlaylistAddResult,
  PlaylistItemOrder,
  PlaylistQuery,
  PlaylistRestoreItem,
  PlaylistResult,
  PlaylistSummary,
  PlaylistTrackQuery
} from './playlist'

export interface BiuApi {
  app: {
    getInfo: () => Promise<AppInfo>
    markRendererReady: () => Promise<void>
    acknowledgeOpenRequest: (id: number) => Promise<void>
    onOpenRequest: (listener: (request: AppOpenRequest) => void) => () => void
    getCrashNotice: () => Promise<CrashNotice | null>
    exportDiagnostics: (options?: DiagnosticsExportOptions) => Promise<DiagnosticsExportResult>
  }
  config: {
    get: () => Promise<AppConfig>
    update: (patch: DeepPartial<AppConfig>) => Promise<AppConfig>
    onChanged: (listener: (config: AppConfig) => void) => () => void
  }
  window: {
    getState: () => Promise<WindowState>
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<void>
    close: () => Promise<void>
    setAlwaysOnTop: (value: boolean) => Promise<WindowState>
    setOpacity: (value: number) => Promise<WindowState>
    onStateChanged: (listener: (state: WindowState) => void) => () => void
  }
  dialogs: {
    selectMusicFolders: () => Promise<string[]>
    selectMusicFiles: () => Promise<string[]>
  }
  files: {
    getPathForFile: (file: unknown) => string
  }
  library: {
    getDirectories: () => Promise<LibraryDirectory[]>
    addDirectories: (paths: string[]) => Promise<LibraryDirectory[]>
    importPaths: (paths: string[]) => Promise<LibraryImportResult>
    removeDirectory: (id: number) => Promise<void>
    getSummary: () => Promise<LibrarySummary>
    getProgress: () => Promise<ScanProgress>
    getGroups: (view: LibraryGroupView, search: string) => Promise<LibraryGroup[]>
    queryTracks: (query: TrackQuery) => Promise<TrackListResult>
    startScan: () => Promise<ScanProgress>
    pauseScan: () => Promise<ScanProgress>
    resumeScan: () => Promise<ScanProgress>
    cancelScan: () => Promise<ScanProgress>
    onProgress: (listener: (progress: ScanProgress) => void) => () => void
    onChanged: (listener: () => void) => () => void
  }
  lyrics: {
    getForTrack: (trackId: number) => Promise<LyricsResult>
  }
  playlist: {
    list: () => Promise<PlaylistSummary[]>
    create: (name: string) => Promise<PlaylistSummary>
    rename: (id: number, name: string) => Promise<PlaylistSummary>
    duplicate: (id: number, name: string) => Promise<PlaylistSummary>
    remove: (id: number) => Promise<void>
    reorder: (ids: number[]) => Promise<PlaylistSummary[]>
    getItems: (query: PlaylistQuery) => Promise<PlaylistResult>
    addTrackIds: (playlistId: number, trackIds: number[]) => Promise<PlaylistAddResult>
    removeItems: (playlistId: number, itemIds: number[]) => Promise<PlaylistRestoreItem[]>
    restoreItems: (playlistId: number, items: PlaylistRestoreItem[]) => Promise<number>
    setItemOrder: (playlistId: number, orders: PlaylistItemOrder[]) => Promise<void>
    moveItem: (playlistId: number, itemId: number, toIndex: number) => Promise<void>
    onChanged: (listener: () => void) => () => void
  }
  playback: {
    getState: () => Promise<PlaybackState>
    getQueue: () => Promise<PlaybackQueue>
    playTrack: (trackId: number, query?: TrackQuery) => Promise<PlaybackState>
    playTrackIds: (trackIds: number[], startTrackId?: number) => Promise<PlaybackState>
    playPlaylistTrack: (
      playlistId: number,
      trackId: number,
      query?: PlaylistTrackQuery
    ) => Promise<PlaybackState>
    enqueue: (trackIds: number[], placement: QueuePlacement) => Promise<PlaybackState>
    playQueueItem: (index: number) => Promise<PlaybackState>
    removeQueueItem: (index: number) => Promise<PlaybackState>
    moveQueueItem: (fromIndex: number, toIndex: number) => Promise<PlaybackState>
    clearQueue: () => Promise<PlaybackState>
    play: () => Promise<PlaybackState>
    pause: () => Promise<PlaybackState>
    stop: () => Promise<PlaybackState>
    next: () => Promise<PlaybackState>
    previous: () => Promise<PlaybackState>
    seek: (positionMs: number) => Promise<PlaybackState>
    setVolume: (volume: number) => Promise<PlaybackState>
    setMuted: (muted: boolean) => Promise<PlaybackState>
    setMode: (mode: PlaybackMode) => Promise<PlaybackState>
    getDevices: () => Promise<EngineDeviceList>
    selectDevice: (id: string | null) => Promise<PlaybackState>
    onStateChanged: (listener: (state: PlaybackState) => void) => () => void
    onDeviceChanged: (listener: (event: EngineDeviceChanged) => void) => () => void
  }
}
