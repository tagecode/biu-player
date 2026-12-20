import { create } from 'zustand'
import type { SortDirection } from '@shared/library'
import type {
  PlaylistAddResult,
  PlaylistItem,
  PlaylistRestoreItem,
  PlaylistSortField,
  PlaylistSummary
} from '@shared/playlist'

const PAGE_SIZE = 200

interface RemovedSnapshot {
  playlistId: number
  items: PlaylistRestoreItem[]
}

interface PlaylistState {
  playlists: PlaylistSummary[]
  activePlaylistId: number | null
  items: PlaylistItem[]
  total: number
  loading: boolean
  loadingMore: boolean
  initialized: boolean
  error: string | null
  search: string
  sortBy: PlaylistSortField
  sortDirection: SortDirection
  selectedIds: Set<number>
  lastRemoved: RemovedSnapshot | null
  init: () => Promise<void>
  refreshPlaylists: () => Promise<void>
  loadItems: (reset: boolean) => Promise<void>
  selectPlaylist: (id: number | null) => Promise<void>
  clearActivePlaylist: () => void
  setSearch: (search: string) => Promise<void>
  setSort: (sortBy: PlaylistSortField, sortDirection: SortDirection) => Promise<void>
  loadMore: () => Promise<void>
  createPlaylist: (name: string) => Promise<PlaylistSummary>
  createPlaylistOnly: (name: string) => Promise<PlaylistSummary>
  renamePlaylist: (id: number, name: string) => Promise<void>
  duplicatePlaylist: (id: number, name: string) => Promise<PlaylistSummary>
  removePlaylist: (id: number) => Promise<void>
  reorderPlaylists: (ids: number[]) => Promise<void>
  addTracks: (playlistId: number, trackIds: number[]) => Promise<PlaylistAddResult>
  removeSelected: () => Promise<PlaylistRestoreItem[]>
  undoRemove: () => Promise<void>
  moveItem: (itemId: number, toIndex: number) => Promise<void>
  toggleSelected: (itemId: number) => void
  selectAllLoaded: () => void
  clearSelection: () => void
}

let initPromise: Promise<void> | null = null
let listenersAttached = false
let loadSequence = 0

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const usePlaylistStore = create<PlaylistState>((set, get) => ({
  playlists: [],
  activePlaylistId: null,
  items: [],
  total: 0,
  loading: false,
  loadingMore: false,
  initialized: false,
  error: null,
  search: '',
  sortBy: 'manual',
  sortDirection: 'asc',
  selectedIds: new Set<number>(),
  lastRemoved: null,

  init: async () => {
    if (get().initialized) return
    if (initPromise) return initPromise

    initPromise = (async () => {
      const api = window.biu
      if (!api) throw new Error('Preload API unavailable')
      if (!listenersAttached) {
        listenersAttached = true
        api.playlist.onChanged(() => {
          void get()
            .refreshPlaylists()
            .then(() => {
              if (get().activePlaylistId !== null) {
                return get().loadItems(true)
              }
              return undefined
            })
            .catch((error: unknown) => {
              set({ error: messageOf(error) })
            })
        })
      }
      await get().refreshPlaylists()
      set({ initialized: true })
    })().catch((error: unknown) => {
      initPromise = null
      set({ error: messageOf(error) })
      throw error
    })
    return initPromise
  },

  refreshPlaylists: async () => {
    const playlists = await window.biu.playlist.list()
    const current = get().activePlaylistId
    const activeExists = current !== null && playlists.some((item) => item.id === current)
    set({
      playlists,
      activePlaylistId: activeExists ? current : null,
      items: activeExists ? get().items : [],
      total: activeExists ? get().total : 0,
      selectedIds: activeExists ? get().selectedIds : new Set<number>(),
      lastRemoved: activeExists ? get().lastRemoved : null
    })
  },

  loadItems: async (reset: boolean): Promise<void> => {
    const state = get()
    const playlistId = state.activePlaylistId
    if (playlistId === null) {
      set({ items: [], total: 0, loading: false, loadingMore: false })
      return
    }
    const sequence = ++loadSequence
    const offset = reset ? 0 : state.items.length
    if (reset) {
      set({ loading: true, loadingMore: false, error: null, items: [], total: 0 })
    } else {
      set({ loadingMore: true, error: null })
    }
    try {
      const result = await window.biu.playlist.getItems({
        playlistId,
        search: state.search,
        sortBy: state.sortBy,
        sortDirection: state.sortDirection,
        limit: PAGE_SIZE,
        offset
      })
      if (sequence !== loadSequence || get().activePlaylistId !== playlistId) return
      set((current) => ({
        items: reset ? result.items : [...current.items, ...result.items],
        total: result.total,
        loading: false,
        loadingMore: false
      }))
    } catch (error) {
      if (sequence !== loadSequence || get().activePlaylistId !== playlistId) return
      set({ loading: false, loadingMore: false, error: messageOf(error) })
      throw error
    }
  },

  selectPlaylist: async (id) => {
    loadSequence += 1
    set({
      activePlaylistId: id,
      items: [],
      total: 0,
      selectedIds: new Set<number>(),
      lastRemoved: null,
      search: '',
      sortBy: 'manual',
      sortDirection: 'asc',
      error: null
    })
    if (id !== null) {
      await get().loadItems(true)
    }
  },

  clearActivePlaylist: () => {
    loadSequence += 1
    set({
      activePlaylistId: null,
      items: [],
      total: 0,
      loading: false,
      loadingMore: false,
      selectedIds: new Set<number>(),
      lastRemoved: null,
      search: '',
      sortBy: 'manual',
      sortDirection: 'asc',
      error: null
    })
  },

  setSearch: async (search) => {
    set({ search })
    await get().loadItems(true)
  },

  setSort: async (sortBy, sortDirection) => {
    set({ sortBy, sortDirection: sortBy === 'manual' ? 'asc' : sortDirection })
    await get().loadItems(true)
  },

  loadMore: async () => {
    const state = get()
    if (state.loading || state.loadingMore || state.items.length >= state.total) return
    await get().loadItems(false)
  },

  createPlaylist: async (name) => {
    const playlist = await get().createPlaylistOnly(name)
    await get().selectPlaylist(playlist.id)
    return playlist
  },

  createPlaylistOnly: async (name) => {
    const playlist = await window.biu.playlist.create(name)
    await get().refreshPlaylists()
    return playlist
  },

  renamePlaylist: async (id, name) => {
    await window.biu.playlist.rename(id, name)
    await get().refreshPlaylists()
  },

  duplicatePlaylist: async (id, name) => {
    const playlist = await window.biu.playlist.duplicate(id, name)
    await get().refreshPlaylists()
    return playlist
  },

  removePlaylist: async (id) => {
    await window.biu.playlist.remove(id)
    if (get().activePlaylistId === id) {
      get().clearActivePlaylist()
    }
    await get().refreshPlaylists()
  },

  reorderPlaylists: async (ids) => {
    const playlists = await window.biu.playlist.reorder(ids)
    set({ playlists })
  },

  addTracks: async (playlistId, trackIds) => {
    const result = await window.biu.playlist.addTrackIds(playlistId, trackIds)
    await get().refreshPlaylists()
    if (get().activePlaylistId === playlistId) {
      await get().loadItems(true)
    }
    return result
  },

  removeSelected: async () => {
    const state = get()
    const playlistId = state.activePlaylistId
    if (playlistId === null || state.selectedIds.size === 0) return []
    const removed = await window.biu.playlist.removeItems(playlistId, [...state.selectedIds])
    if (removed.length > 0) {
      set({ lastRemoved: { playlistId, items: removed } })
    }
    set({ selectedIds: new Set<number>() })
    await get().refreshPlaylists()
    await get().loadItems(true)
    return removed
  },

  undoRemove: async () => {
    const snapshot = get().lastRemoved
    if (!snapshot) return
    await window.biu.playlist.restoreItems(snapshot.playlistId, snapshot.items)
    set({ lastRemoved: null })
    await get().refreshPlaylists()
    if (get().activePlaylistId === snapshot.playlistId) {
      await get().loadItems(true)
    }
  },

  moveItem: async (itemId, toIndex) => {
    const state = get()
    const playlistId = state.activePlaylistId
    if (playlistId === null) return
    const fromIndex = state.items.findIndex((item) => item.itemId === itemId)
    if (fromIndex < 0 || fromIndex === toIndex) return
    const reordered = [...state.items]
    const [moved] = reordered.splice(fromIndex, 1)
    if (!moved) return
    const target = Math.min(Math.max(0, toIndex), reordered.length)
    reordered.splice(target, 0, moved)
    set({
      items: reordered.map((item, index) => ({ ...item, sortOrder: index }))
    })
    try {
      await window.biu.playlist.moveItem(playlistId, itemId, target)
      await get().loadItems(true)
    } catch (error) {
      await get().loadItems(true)
      set({ error: messageOf(error) })
      throw error
    }
  },

  toggleSelected: (itemId) => {
    const selected = new Set(get().selectedIds)
    if (selected.has(itemId)) {
      selected.delete(itemId)
    } else {
      selected.add(itemId)
    }
    set({ selectedIds: selected })
  },

  selectAllLoaded: () => {
    set({ selectedIds: new Set(get().items.map((item) => item.itemId)) })
  },

  clearSelection: () => set({ selectedIds: new Set<number>() })
}))

export function useActivePlaylist(): PlaylistSummary | null {
  return usePlaylistStore((state) =>
    state.activePlaylistId === null
      ? null
      : (state.playlists.find((item) => item.id === state.activePlaylistId) ?? null)
  )
}
