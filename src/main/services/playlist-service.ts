import type {
  PlaylistAddResult,
  PlaylistItemOrder,
  PlaylistQuery,
  PlaylistRestoreItem,
  PlaylistResult,
  PlaylistSummary
} from '@shared/playlist'
import type { PlaylistRepository } from './playlist-repository'

type ChangedListener = () => void

function cleanName(name: string): string {
  const value = name.trim()
  if (!value) {
    throw new Error('Playlist name is required')
  }
  if (value.length > 120) {
    throw new Error('Playlist name is too long')
  }
  return value
}

export class PlaylistService {
  private readonly changedListeners = new Set<ChangedListener>()

  constructor(private readonly repository: PlaylistRepository) {}

  onChanged(listener: ChangedListener): () => void {
    this.changedListeners.add(listener)
    return () => this.changedListeners.delete(listener)
  }

  private emitChanged(): void {
    for (const listener of this.changedListeners) {
      listener()
    }
  }

  list(): PlaylistSummary[] {
    return this.repository.list()
  }

  create(name: string): PlaylistSummary {
    const playlist = this.repository.create(cleanName(name))
    this.emitChanged()
    return playlist
  }

  rename(id: number, name: string): PlaylistSummary {
    const playlist = this.repository.rename(id, cleanName(name))
    this.emitChanged()
    return playlist
  }

  duplicate(id: number, name: string): PlaylistSummary {
    const playlist = this.repository.duplicate(id, cleanName(name))
    this.emitChanged()
    return playlist
  }

  remove(id: number): void {
    this.repository.remove(id)
    this.emitChanged()
  }

  reorder(ids: number[]): PlaylistSummary[] {
    const playlists = this.repository.reorder(ids)
    this.emitChanged()
    return playlists
  }

  getItems(query: PlaylistQuery): PlaylistResult {
    return this.repository.getItems(query)
  }

  getTrackIds(
    playlistId: number,
    options: Omit<PlaylistQuery, 'playlistId' | 'limit' | 'offset'> = {}
  ): number[] {
    return this.repository.getTrackIds(playlistId, options)
  }

  addTrackIds(playlistId: number, trackIds: number[]): PlaylistAddResult {
    const result = this.repository.addTrackIds(playlistId, trackIds)
    if (result.added > 0) this.emitChanged()
    return result
  }

  removeItems(playlistId: number, itemIds: number[]): PlaylistRestoreItem[] {
    const removed = this.repository.removeItems(playlistId, itemIds)
    if (removed.length > 0) this.emitChanged()
    return removed
  }

  restoreItems(playlistId: number, items: PlaylistRestoreItem[]): number {
    const restored = this.repository.restoreItems(playlistId, items)
    if (restored > 0) this.emitChanged()
    return restored
  }

  moveItem(playlistId: number, itemId: number, toIndex: number): void {
    this.repository.moveItem(playlistId, itemId, toIndex)
    this.emitChanged()
  }

  setItemOrder(playlistId: number, orders: PlaylistItemOrder[]): void {
    this.repository.setItemOrder(playlistId, orders)
    this.emitChanged()
  }
}
