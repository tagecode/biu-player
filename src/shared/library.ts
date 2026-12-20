import type { LibraryView, Track } from './types'

export const AUDIO_EXTENSIONS = [
  'mp3',
  'flac',
  'wav',
  'm4a',
  'aac',
  'alac',
  'ogg',
  'oga',
  'aiff',
  'aif',
  'aifc'
] as const

export const AUDIO_FILE_FILTER = {
  name: '音频文件',
  extensions: [...AUDIO_EXTENSIONS]
}

export type ScanPhase = 'idle' | 'scanning' | 'paused' | 'completed' | 'cancelled' | 'error'

export interface ScanProgress {
  phase: ScanPhase
  active: boolean
  directoryId: number | null
  directoryPath: string | null
  currentPath: string | null
  filesScanned: number
  tracksFound: number
  errors: number
  startedAt: number | null
  finishedAt: number | null
  message: string | null
}

export interface LibraryDirectory {
  id: number
  path: string
  addedAt: number
  lastScannedAt: number | null
  trackCount: number
}

export interface LibrarySummary {
  tracks: number
  albums: number
  artists: number
  directories: number
  missing: number
}

export interface LibraryImportResult {
  trackIds: number[]
  added: number
  duplicates: number
  filesImported: number
  filesSkipped: number
  directories: LibraryDirectory[]
  scan: ScanProgress | null
}

export type LibraryGroupView = Exclude<LibraryView, 'songs'>

export type TrackSortField =
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'year'
  | 'durationMs'
  | 'addedAt'
  | 'filename'
  | 'format'

export type SortDirection = 'asc' | 'desc'

export interface TrackFilter {
  album?: string
  artist?: string
  albumArtist?: string
  genre?: string
  year?: number | null
  directoryId?: number
}

export interface TrackQuery {
  search?: string
  filter?: TrackFilter
  sortBy?: TrackSortField
  sortDirection?: SortDirection
  limit?: number
  offset?: number
}

export interface TrackListResult {
  items: Track[]
  total: number
  limit: number
  offset: number
}

export interface LibraryGroup {
  key: string
  label: string
  secondary: string
  count: number
  filter: TrackFilter
}
