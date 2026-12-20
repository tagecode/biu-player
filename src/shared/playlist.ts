import type { SortDirection } from './library'
import type { Track } from './types'

export type PlaylistSortField =
  | 'manual'
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'year'
  | 'durationMs'
  | 'addedAt'
  | 'path'

export interface PlaylistSummary {
  id: number
  name: string
  sortOrder: number
  trackCount: number
  createdAt: number
  updatedAt: number
}

export interface PlaylistItem {
  itemId: number
  playlistId: number
  trackId: number
  sortOrder: number
  addedAt: number
  track: Track
}

export interface PlaylistQuery {
  playlistId: number
  search?: string
  sortBy?: PlaylistSortField
  sortDirection?: SortDirection
  limit?: number
  offset?: number
}

export interface PlaylistResult {
  items: PlaylistItem[]
  total: number
  limit: number
  offset: number
  sortBy: PlaylistSortField
  sortDirection: SortDirection
}

export type PlaylistTrackQuery = Pick<PlaylistQuery, 'search' | 'sortBy' | 'sortDirection'>

export interface PlaylistItemOrder {
  itemId: number
  sortOrder: number
}

export interface PlaylistRestoreItem {
  trackId: number
  sortOrder: number
  addedAt: number
}

export interface PlaylistAddResult {
  added: number
  duplicates: number
  missing: number
}
