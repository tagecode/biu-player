export type ThemeName = 'light' | 'dark'

export type Language = 'zh-CN' | 'zh-TW' | 'en-US'

export type PlaybackMode = 'sequence' | 'repeat-all' | 'repeat-one' | 'shuffle'

export type LibraryView =
  'songs' | 'albums' | 'artists' | 'album-artists' | 'genres' | 'years' | 'folders'

export interface AppInfo {
  name: string
  displayName: string
  version: string
  electron: string
  chrome: string
  node: string
  platform: string
  arch: string
  userDataPath: string
  isPackaged: boolean
  isPortable: boolean
  isE2E: boolean
}

export interface WindowState {
  isMaximized: boolean
  isAlwaysOnTop: boolean
  opacity: number
}

export type OpenRequestAction = 'play' | 'enqueue'

export interface AppOpenRequest {
  id: number
  paths: string[]
  action: OpenRequestAction
}

export interface AppConfig {
  schemaVersion: 1
  theme: ThemeName
  language: Language
  layout: {
    sidebarWidth: number
    lyricsWidth: number
    showSidebar: boolean
    showLyrics: boolean
    libraryView: LibraryView
  }
  playback: {
    volume: number
    muted: boolean
    mode: PlaybackMode
    outputDeviceId: string | null
  }
  window: {
    width: number
    height: number
    x: number | null
    y: number | null
    alwaysOnTop: boolean
    opacity: number
    closeToTray: boolean
  }
  library: {
    excludeHidden: boolean
    excludeDirectories: string[]
  }
  lyrics: {
    syncEnabled: boolean
  }
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K]
}

export interface Track {
  id: number
  path: string
  filename: string
  title: string
  artist: string
  album: string
  albumArtist: string
  genre: string
  year: number | null
  trackNo: number | null
  discNo: number | null
  durationMs: number
  format: string
  sampleRate: number | null
  bitDepth: number | null
  channels: number | null
  bitrate: number | null
  fileSize: number
  mtimeMs: number
  addedAt: number
  missing: boolean
}
