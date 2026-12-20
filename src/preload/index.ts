import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { BiuApi } from '@shared/api'
import { IPC } from '@shared/ipc'
import type { AppConfig, AppInfo, DeepPartial, PlaybackMode, WindowState } from '@shared/types'
import type {
  LibraryDirectory,
  LibraryGroup,
  LibraryGroupView,
  LibrarySummary,
  ScanProgress,
  TrackListResult,
  TrackQuery
} from '@shared/library'
import type { PlaybackState } from '@shared/playback'
import type { EngineDeviceChanged, EngineDeviceList } from '@shared/engine'

const api: BiuApi = {
  app: {
    getInfo: () => ipcRenderer.invoke(IPC.appInfo) as Promise<AppInfo>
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
  library: {
    getDirectories: () =>
      ipcRenderer.invoke(IPC.libraryGetDirectories) as Promise<LibraryDirectory[]>,
    addDirectories: (paths: string[]) =>
      ipcRenderer.invoke(IPC.libraryAddDirectories, paths) as Promise<LibraryDirectory[]>,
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
  playback: {
    getState: () => ipcRenderer.invoke(IPC.playbackGetState) as Promise<PlaybackState>,
    playTrack: (trackId: number, query?: TrackQuery) =>
      ipcRenderer.invoke(IPC.playbackPlayTrack, trackId, query) as Promise<PlaybackState>,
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
