import type { LibraryGroupView, TrackFilter, TrackQuery, TrackSortField } from '@shared/library'
import type { PlaybackMode } from '@shared/types'
import type { QueuePlacement } from '@shared/playback'
import type {
  PlaylistItemOrder,
  PlaylistQuery,
  PlaylistRestoreItem,
  PlaylistSortField,
  PlaylistTrackQuery
} from '@shared/playlist'

const GROUP_VIEWS: readonly LibraryGroupView[] = [
  'albums',
  'artists',
  'album-artists',
  'genres',
  'years',
  'folders'
]

const PLAYBACK_MODES: readonly PlaybackMode[] = ['sequence', 'repeat-all', 'repeat-one', 'shuffle']

const SORT_FIELDS: readonly TrackSortField[] = [
  'title',
  'artist',
  'album',
  'albumArtist',
  'year',
  'durationMs',
  'addedAt',
  'filename',
  'format'
]

const PLAYLIST_SORT_FIELDS: readonly PlaylistSortField[] = [
  'manual',
  'title',
  'artist',
  'album',
  'albumArtist',
  'year',
  'durationMs',
  'addedAt',
  'path'
]

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseGroupView(value: unknown): LibraryGroupView {
  if (typeof value !== 'string' || !GROUP_VIEWS.includes(value as LibraryGroupView)) {
    throw new Error('Invalid library view')
  }
  return value as LibraryGroupView
}

export function parseSearch(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') {
    throw new Error('Invalid search query')
  }
  return value.slice(0, 500)
}

const MAX_PATH_LENGTH = 4096

function parsePathList(value: unknown, message: string, maxItems: number): string[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (item) =>
        typeof item !== 'string' ||
        item.length === 0 ||
        item.length > MAX_PATH_LENGTH ||
        item.includes('\0')
    )
  ) {
    throw new Error(message)
  }
  return value.slice(0, maxItems) as string[]
}

export function parseDirectoryList(value: unknown): string[] {
  return parsePathList(value, 'Invalid directory list', 100)
}

export function parseImportPaths(value: unknown): string[] {
  return parsePathList(value, 'Invalid import path list', 1000)
}

export function parseTrackFilter(value: unknown): TrackFilter {
  if (!isRecord(value)) {
    throw new Error('Invalid track filter')
  }
  const filter: TrackFilter = {}
  for (const key of ['album', 'artist', 'albumArtist', 'genre'] as const) {
    const entry = value[key]
    if (entry !== undefined) {
      if (typeof entry !== 'string') throw new Error(`Invalid ${key} filter`)
      filter[key] = entry
    }
  }
  if ('year' in value) {
    if (value.year !== null && typeof value.year !== 'number') {
      throw new Error('Invalid year filter')
    }
    if (typeof value.year === 'number' && !Number.isFinite(value.year)) {
      throw new Error('Invalid year filter')
    }
    filter.year = value.year as number | null
  }
  if ('directoryId' in value) {
    if (
      typeof value.directoryId !== 'number' ||
      !Number.isInteger(value.directoryId) ||
      value.directoryId < 0
    ) {
      throw new Error('Invalid directory filter')
    }
    filter.directoryId = value.directoryId
  }
  return filter
}

export function parseTrackId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error('Invalid track id')
  }
  return value
}

export function parsePositiveInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(`Invalid ${label}`)
  }
  return value
}

export function parsePlaylistId(value: unknown): number {
  return parsePositiveInteger(value, 'playlist id')
}

export function parseNonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid ${label}`)
  }
  return value
}

export function parsePlaylistName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('Invalid playlist name')
  }
  const name = value.trim()
  if (!name || name.length > 120) {
    throw new Error('Invalid playlist name')
  }
  return name
}

export function parseIdList(value: unknown, label: string, maximum = 20000): number[] {
  if (!Array.isArray(value) || value.length > maximum) {
    throw new Error(`Invalid ${label}`)
  }
  return value.map((entry) => parsePositiveInteger(entry, label))
}

export function parsePlaylistQuery(value: unknown): PlaylistQuery {
  if (!isRecord(value)) {
    throw new Error('Invalid playlist query')
  }
  const query: PlaylistQuery = {
    playlistId: parsePlaylistId(value.playlistId)
  }
  if (value.search !== undefined) {
    if (typeof value.search !== 'string') throw new Error('Invalid search query')
    query.search = value.search.slice(0, 500)
  }
  if (value.sortBy !== undefined) {
    if (
      typeof value.sortBy !== 'string' ||
      !PLAYLIST_SORT_FIELDS.includes(value.sortBy as PlaylistSortField)
    ) {
      throw new Error('Invalid playlist sort field')
    }
    query.sortBy = value.sortBy as PlaylistSortField
  }
  if (value.sortDirection !== undefined) {
    if (value.sortDirection !== 'asc' && value.sortDirection !== 'desc') {
      throw new Error('Invalid sort direction')
    }
    query.sortDirection = value.sortDirection
  }
  if (value.limit !== undefined) {
    if (
      typeof value.limit !== 'number' ||
      !Number.isInteger(value.limit) ||
      value.limit < 1 ||
      value.limit > 100000
    ) {
      throw new Error('Invalid limit')
    }
    query.limit = value.limit
  }
  if (value.offset !== undefined) {
    if (typeof value.offset !== 'number' || !Number.isInteger(value.offset) || value.offset < 0) {
      throw new Error('Invalid offset')
    }
    query.offset = value.offset
  }
  return query
}

export function parseQueuePlacement(value: unknown): QueuePlacement {
  if (value !== 'next' && value !== 'end') {
    throw new Error('Invalid queue placement')
  }
  return value
}

export function parsePlaylistTrackQuery(value: unknown): PlaylistTrackQuery {
  if (!isRecord(value)) {
    throw new Error('Invalid playlist query')
  }
  const query: PlaylistTrackQuery = {}
  if (value.search !== undefined) {
    if (typeof value.search !== 'string') throw new Error('Invalid search query')
    query.search = value.search.slice(0, 500)
  }
  if (value.sortBy !== undefined) {
    if (
      typeof value.sortBy !== 'string' ||
      !PLAYLIST_SORT_FIELDS.includes(value.sortBy as PlaylistSortField)
    ) {
      throw new Error('Invalid playlist sort field')
    }
    query.sortBy = value.sortBy as PlaylistSortField
  }
  if (value.sortDirection !== undefined) {
    if (value.sortDirection !== 'asc' && value.sortDirection !== 'desc') {
      throw new Error('Invalid sort direction')
    }
    query.sortDirection = value.sortDirection
  }
  return query
}

export function parsePlaylistItemOrders(value: unknown): PlaylistItemOrder[] {
  if (!Array.isArray(value) || value.length > 20000) {
    throw new Error('Invalid playlist item order')
  }
  return value.map((entry) => {
    if (!isRecord(entry)) throw new Error('Invalid playlist item order')
    if (
      typeof entry.sortOrder !== 'number' ||
      !Number.isInteger(entry.sortOrder) ||
      entry.sortOrder < 0
    ) {
      throw new Error('Invalid playlist sort order')
    }
    return {
      itemId: parsePositiveInteger(entry.itemId, 'playlist item id'),
      sortOrder: entry.sortOrder
    }
  })
}

export function parsePlaylistRestoreItems(value: unknown): PlaylistRestoreItem[] {
  if (!Array.isArray(value) || value.length > 20000) {
    throw new Error('Invalid playlist restore items')
  }
  return value.map((entry) => {
    if (!isRecord(entry)) throw new Error('Invalid playlist restore items')
    const trackId = parsePositiveInteger(entry.trackId, 'track id')
    if (
      typeof entry.sortOrder !== 'number' ||
      !Number.isInteger(entry.sortOrder) ||
      entry.sortOrder < 0 ||
      typeof entry.addedAt !== 'number' ||
      !Number.isFinite(entry.addedAt)
    ) {
      throw new Error('Invalid playlist restore items')
    }
    return { trackId, sortOrder: entry.sortOrder, addedAt: entry.addedAt }
  })
}

export function parsePlaybackMode(value: unknown): PlaybackMode {
  if (typeof value !== 'string' || !PLAYBACK_MODES.includes(value as PlaybackMode)) {
    throw new Error('Invalid playback mode')
  }
  return value as PlaybackMode
}

export function parseDeviceId(value: unknown): string | null {
  if (value === null) {
    return null
  }
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Invalid output device id')
  }
  return value.trim()
}

export function parseFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid ${label}`)
  }
  return value
}

export function parseTrackQuery(value: unknown): TrackQuery {
  if (!isRecord(value)) {
    throw new Error('Invalid track query')
  }
  const query: TrackQuery = {}
  if (value.search !== undefined) {
    if (typeof value.search !== 'string') throw new Error('Invalid search query')
    query.search = value.search.slice(0, 500)
  }
  if (value.filter !== undefined) {
    query.filter = parseTrackFilter(value.filter)
  }
  if (value.sortBy !== undefined) {
    if (typeof value.sortBy !== 'string' || !SORT_FIELDS.includes(value.sortBy as TrackSortField)) {
      throw new Error('Invalid sort field')
    }
    query.sortBy = value.sortBy as TrackSortField
  }
  if (value.sortDirection !== undefined) {
    if (value.sortDirection !== 'asc' && value.sortDirection !== 'desc') {
      throw new Error('Invalid sort direction')
    }
    query.sortDirection = value.sortDirection
  }
  if (value.limit !== undefined) {
    if (
      typeof value.limit !== 'number' ||
      !Number.isInteger(value.limit) ||
      value.limit < 1 ||
      value.limit > 5000
    ) {
      throw new Error('Invalid limit')
    }
    query.limit = value.limit
  }
  if (value.offset !== undefined) {
    if (typeof value.offset !== 'number' || !Number.isInteger(value.offset) || value.offset < 0) {
      throw new Error('Invalid offset')
    }
    query.offset = value.offset
  }
  return query
}
