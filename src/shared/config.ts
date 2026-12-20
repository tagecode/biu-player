import type {
  AppConfig,
  DeepPartial,
  Language,
  LibraryView,
  PlaybackMode,
  ThemeName
} from './types'

export const CONFIG_VERSION = 1 as const

export const DEFAULT_CONFIG: AppConfig = {
  schemaVersion: CONFIG_VERSION,
  theme: 'light',
  language: 'zh-CN',
  layout: {
    sidebarWidth: 264,
    lyricsWidth: 340,
    showSidebar: true,
    showLyrics: true,
    libraryView: 'songs'
  },
  playback: {
    volume: 0.72,
    muted: false,
    mode: 'sequence',
    outputDeviceId: null
  },
  window: {
    width: 1180,
    height: 780,
    x: null,
    y: null,
    alwaysOnTop: false,
    opacity: 1,
    closeToTray: false
  },
  library: {
    excludeHidden: true
  },
  lyrics: {
    syncEnabled: true
  }
}

const THEMES: ThemeName[] = ['light', 'dark']
const LANGUAGES: Language[] = ['zh-CN', 'zh-TW', 'en-US']
const PLAYBACK_MODES: PlaybackMode[] = ['sequence', 'repeat-all', 'repeat-one', 'shuffle']
const LIBRARY_VIEWS: LibraryView[] = [
  'songs',
  'albums',
  'artists',
  'album-artists',
  'genres',
  'years',
  'folders'
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cloneConfig(config: AppConfig): AppConfig {
  return JSON.parse(JSON.stringify(config)) as AppConfig
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback
}

function numberInRange(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function nullableNumber(value: unknown, fallback: number | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

export function mergeConfig(base: AppConfig, patch: DeepPartial<AppConfig>): AppConfig {
  if (!isRecord(patch)) return cloneConfig(base)

  const next = cloneConfig(base)

  if (patch.theme !== undefined) next.theme = patch.theme
  if (patch.language !== undefined) next.language = patch.language

  if (isRecord(patch.layout)) {
    if (patch.layout.sidebarWidth !== undefined) {
      next.layout.sidebarWidth = patch.layout.sidebarWidth
    }
    if (patch.layout.lyricsWidth !== undefined) next.layout.lyricsWidth = patch.layout.lyricsWidth
    if (patch.layout.showSidebar !== undefined) {
      next.layout.showSidebar = patch.layout.showSidebar
    }
    if (patch.layout.showLyrics !== undefined) next.layout.showLyrics = patch.layout.showLyrics
    if (patch.layout.libraryView !== undefined) next.layout.libraryView = patch.layout.libraryView
  }

  if (isRecord(patch.playback)) {
    if (patch.playback.volume !== undefined) next.playback.volume = patch.playback.volume
    if (patch.playback.muted !== undefined) next.playback.muted = patch.playback.muted
    if (patch.playback.mode !== undefined) next.playback.mode = patch.playback.mode
    if (patch.playback.outputDeviceId !== undefined) {
      next.playback.outputDeviceId = patch.playback.outputDeviceId
    }
  }

  if (isRecord(patch.window)) {
    if (patch.window.width !== undefined) next.window.width = patch.window.width
    if (patch.window.height !== undefined) next.window.height = patch.window.height
    if (patch.window.x !== undefined) next.window.x = patch.window.x
    if (patch.window.y !== undefined) next.window.y = patch.window.y
    if (patch.window.alwaysOnTop !== undefined) {
      next.window.alwaysOnTop = patch.window.alwaysOnTop
    }
    if (patch.window.opacity !== undefined) next.window.opacity = patch.window.opacity
    if (patch.window.closeToTray !== undefined) {
      next.window.closeToTray = patch.window.closeToTray
    }
  }

  if (isRecord(patch.library) && patch.library.excludeHidden !== undefined) {
    next.library.excludeHidden = patch.library.excludeHidden
  }

  if (isRecord(patch.lyrics) && patch.lyrics.syncEnabled !== undefined) {
    next.lyrics.syncEnabled = patch.lyrics.syncEnabled
  }

  return normalizeConfig(next)
}

export function normalizeConfig(value: unknown): AppConfig {
  const source = isRecord(value) ? value : {}
  const defaults = DEFAULT_CONFIG
  const layout = isRecord(source.layout) ? source.layout : {}
  const playback = isRecord(source.playback) ? source.playback : {}
  const windowConfig = isRecord(source.window) ? source.window : {}
  const library = isRecord(source.library) ? source.library : {}
  const lyrics = isRecord(source.lyrics) ? source.lyrics : {}

  return {
    schemaVersion: CONFIG_VERSION,
    theme: oneOf(source.theme, THEMES, defaults.theme),
    language: oneOf(source.language, LANGUAGES, defaults.language),
    layout: {
      sidebarWidth: numberInRange(layout.sidebarWidth, defaults.layout.sidebarWidth, 200, 460),
      lyricsWidth: numberInRange(layout.lyricsWidth, defaults.layout.lyricsWidth, 260, 520),
      showSidebar: booleanValue(layout.showSidebar, defaults.layout.showSidebar),
      showLyrics: booleanValue(layout.showLyrics, defaults.layout.showLyrics),
      libraryView: oneOf(layout.libraryView, LIBRARY_VIEWS, defaults.layout.libraryView)
    },
    playback: {
      volume: numberInRange(playback.volume, defaults.playback.volume, 0, 1),
      muted: booleanValue(playback.muted, defaults.playback.muted),
      mode: oneOf(playback.mode, PLAYBACK_MODES, defaults.playback.mode),
      outputDeviceId: stringOrNull(playback.outputDeviceId)
    },
    window: {
      width: numberInRange(windowConfig.width, defaults.window.width, 640, 3840),
      height: numberInRange(windowConfig.height, defaults.window.height, 520, 2160),
      x: nullableNumber(windowConfig.x, defaults.window.x),
      y: nullableNumber(windowConfig.y, defaults.window.y),
      alwaysOnTop: booleanValue(windowConfig.alwaysOnTop, defaults.window.alwaysOnTop),
      opacity: numberInRange(windowConfig.opacity, defaults.window.opacity, 0.35, 1),
      closeToTray: booleanValue(windowConfig.closeToTray, defaults.window.closeToTray)
    },
    library: {
      excludeHidden: booleanValue(library.excludeHidden, defaults.library.excludeHidden)
    },
    lyrics: {
      syncEnabled: booleanValue(lyrics.syncEnabled, defaults.lyrics.syncEnabled)
    }
  }
}
