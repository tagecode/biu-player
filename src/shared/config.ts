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
    excludeHidden: true,
    excludeDirectories: []
  },
  lyrics: {
    syncEnabled: true
  }
}

export type ConfigIssueReason = 'invalid-type' | 'invalid-value' | 'out-of-range'

export interface ConfigIssue {
  path: string
  value: unknown
  reason: ConfigIssueReason
  detail: string
}

export type ConfigIssueReporter = (issue: ConfigIssue) => void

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

function objectField(
  value: unknown,
  path: string,
  report?: ConfigIssueReporter
): Record<string, unknown> {
  if (isRecord(value)) return value
  if (value !== undefined) {
    report?.({
      path,
      value,
      reason: 'invalid-type',
      detail: 'Expected an object; defaults were used instead.'
    })
  }
  return {}
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
  path: string,
  report?: ConfigIssueReporter
): T {
  if (value === undefined) return fallback
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T
  }
  report?.({
    path,
    value,
    reason: typeof value === 'string' ? 'invalid-value' : 'invalid-type',
    detail: `Expected one of ${allowed.join(', ')}; using ${JSON.stringify(fallback)}.`
  })
  return fallback
}

function numberInRange(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  path: string,
  report?: ConfigIssueReporter
): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    report?.({
      path,
      value,
      reason: typeof value === 'number' ? 'invalid-value' : 'invalid-type',
      detail: `Expected a finite number; using ${fallback}.`
    })
    return fallback
  }
  if (value < min || value > max) {
    const clamped = Math.min(max, Math.max(min, value))
    report?.({
      path,
      value,
      reason: 'out-of-range',
      detail: `Expected ${min}-${max}; clamped to ${clamped}.`
    })
    return clamped
  }
  return value
}

function booleanValue(
  value: unknown,
  fallback: boolean,
  path: string,
  report?: ConfigIssueReporter
): boolean {
  if (value === undefined) return fallback
  if (typeof value === 'boolean') return value
  report?.({
    path,
    value,
    reason: 'invalid-type',
    detail: `Expected a boolean; using ${fallback}.`
  })
  return fallback
}

function stringArrayValue(
  value: unknown,
  fallback: string[],
  path: string,
  report?: ConfigIssueReporter
): string[] {
  if (value === undefined) return [...fallback]
  if (!Array.isArray(value)) {
    report?.({
      path,
      value,
      reason: 'invalid-type',
      detail: 'Expected an array of directory paths; using the default.'
    })
    return [...fallback]
  }

  const result: string[] = []
  const seen = new Set<string>()
  for (const [index, item] of value.entries()) {
    if (typeof item !== 'string') {
      report?.({
        path: `${path}[${index}]`,
        value: item,
        reason: 'invalid-type',
        detail: 'Expected a directory path string; the entry was skipped.'
      })
      continue
    }
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

function nullableNumber(
  value: unknown,
  fallback: number | null,
  path: string,
  report?: ConfigIssueReporter
): number | null {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'number' && Number.isFinite(value)) return value
  report?.({
    path,
    value,
    reason: typeof value === 'number' ? 'invalid-value' : 'invalid-type',
    detail: 'Expected a finite number or null.'
  })
  return fallback
}

function stringOrNull(value: unknown, path: string, report?: ConfigIssueReporter): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'string') return value.trim() ? value : null
  report?.({
    path,
    value,
    reason: 'invalid-type',
    detail: 'Expected a string or null.'
  })
  return null
}

export function mergeConfig(
  base: AppConfig,
  patch: DeepPartial<AppConfig>,
  report?: ConfigIssueReporter
): AppConfig {
  if (!isRecord(patch)) {
    report?.({
      path: '',
      value: patch,
      reason: 'invalid-type',
      detail: 'Expected a configuration object; the existing configuration was kept.'
    })
    return cloneConfig(base)
  }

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
  if (isRecord(patch.library) && patch.library.excludeDirectories !== undefined) {
    next.library.excludeDirectories = patch.library.excludeDirectories as string[]
  }

  if (isRecord(patch.lyrics) && patch.lyrics.syncEnabled !== undefined) {
    next.lyrics.syncEnabled = patch.lyrics.syncEnabled
  }

  return normalizeConfig(next, report)
}

export function normalizeConfig(value: unknown, report?: ConfigIssueReporter): AppConfig {
  const source = isRecord(value) ? value : {}
  if (value !== undefined && !isRecord(value)) {
    report?.({
      path: '',
      value,
      reason: 'invalid-type',
      detail: 'Expected a configuration object; defaults were used.'
    })
  }

  const defaults = DEFAULT_CONFIG
  const layout = objectField(source.layout, 'layout', report)
  const playback = objectField(source.playback, 'playback', report)
  const windowConfig = objectField(source.window, 'window', report)
  const library = objectField(source.library, 'library', report)
  const lyrics = objectField(source.lyrics, 'lyrics', report)

  return {
    schemaVersion: CONFIG_VERSION,
    theme: oneOf(source.theme, THEMES, defaults.theme, 'theme', report),
    language: oneOf(source.language, LANGUAGES, defaults.language, 'language', report),
    layout: {
      sidebarWidth: numberInRange(
        layout.sidebarWidth,
        defaults.layout.sidebarWidth,
        200,
        460,
        'layout.sidebarWidth',
        report
      ),
      lyricsWidth: numberInRange(
        layout.lyricsWidth,
        defaults.layout.lyricsWidth,
        260,
        520,
        'layout.lyricsWidth',
        report
      ),
      showSidebar: booleanValue(
        layout.showSidebar,
        defaults.layout.showSidebar,
        'layout.showSidebar',
        report
      ),
      showLyrics: booleanValue(
        layout.showLyrics,
        defaults.layout.showLyrics,
        'layout.showLyrics',
        report
      ),
      libraryView: oneOf(
        layout.libraryView,
        LIBRARY_VIEWS,
        defaults.layout.libraryView,
        'layout.libraryView',
        report
      )
    },
    playback: {
      volume: numberInRange(
        playback.volume,
        defaults.playback.volume,
        0,
        1,
        'playback.volume',
        report
      ),
      muted: booleanValue(playback.muted, defaults.playback.muted, 'playback.muted', report),
      mode: oneOf(playback.mode, PLAYBACK_MODES, defaults.playback.mode, 'playback.mode', report),
      outputDeviceId: stringOrNull(playback.outputDeviceId, 'playback.outputDeviceId', report)
    },
    window: {
      width: numberInRange(
        windowConfig.width,
        defaults.window.width,
        640,
        3840,
        'window.width',
        report
      ),
      height: numberInRange(
        windowConfig.height,
        defaults.window.height,
        520,
        2160,
        'window.height',
        report
      ),
      x: nullableNumber(windowConfig.x, defaults.window.x, 'window.x', report),
      y: nullableNumber(windowConfig.y, defaults.window.y, 'window.y', report),
      alwaysOnTop: booleanValue(
        windowConfig.alwaysOnTop,
        defaults.window.alwaysOnTop,
        'window.alwaysOnTop',
        report
      ),
      opacity: numberInRange(
        windowConfig.opacity,
        defaults.window.opacity,
        0.35,
        1,
        'window.opacity',
        report
      ),
      closeToTray: booleanValue(
        windowConfig.closeToTray,
        defaults.window.closeToTray,
        'window.closeToTray',
        report
      )
    },
    library: {
      excludeHidden: booleanValue(
        library.excludeHidden,
        defaults.library.excludeHidden,
        'library.excludeHidden',
        report
      ),
      excludeDirectories: stringArrayValue(
        library.excludeDirectories,
        defaults.library.excludeDirectories,
        'library.excludeDirectories',
        report
      )
    },
    lyrics: {
      syncEnabled: booleanValue(
        lyrics.syncEnabled,
        defaults.lyrics.syncEnabled,
        'lyrics.syncEnabled',
        report
      )
    }
  }
}
