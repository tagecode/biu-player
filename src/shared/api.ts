import type { AppConfig, AppInfo, DeepPartial, PlaybackMode, WindowState } from './types'
import type {
  LibraryDirectory,
  LibraryGroup,
  LibraryGroupView,
  LibrarySummary,
  ScanProgress,
  TrackListResult,
  TrackQuery
} from './library'
import type { PlaybackState } from './playback'
import type { EngineDeviceChanged, EngineDeviceList } from './engine'

export interface BiuApi {
  app: {
    getInfo: () => Promise<AppInfo>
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
  library: {
    getDirectories: () => Promise<LibraryDirectory[]>
    addDirectories: (paths: string[]) => Promise<LibraryDirectory[]>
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
  playback: {
    getState: () => Promise<PlaybackState>
    playTrack: (trackId: number, query?: TrackQuery) => Promise<PlaybackState>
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
