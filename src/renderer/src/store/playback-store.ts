import { create } from 'zustand'
import type { PlaybackMode } from '@shared/types'
import type { TrackQuery } from '@shared/library'
import type { PlaybackQueue, PlaybackState, QueuePlacement } from '@shared/playback'
import type { PlaylistTrackQuery } from '@shared/playlist'
import type { EngineDeviceChanged, EngineDeviceList } from '@shared/engine'

const INITIAL_STATE: PlaybackState = {
  status: 'idle',
  track: null,
  positionMs: 0,
  durationMs: 0,
  volume: 0.72,
  muted: false,
  mode: 'sequence',
  queueLength: 0,
  queueIndex: -1,
  upNextLength: 0,
  error: null,
  output: null
}

const INITIAL_QUEUE: PlaybackQueue = {
  current: null,
  upNext: []
}

interface PlaybackStore extends PlaybackState {
  initialized: boolean
  devices: EngineDeviceList | null
  deviceEvent: EngineDeviceChanged | null
  queue: PlaybackQueue
  init: () => Promise<void>
  refreshQueue: () => Promise<void>
  playTrack: (trackId: number, query?: TrackQuery) => Promise<void>
  playTrackIds: (trackIds: number[], startTrackId?: number) => Promise<void>
  playPlaylistTrack: (
    playlistId: number,
    trackId: number,
    query?: PlaylistTrackQuery
  ) => Promise<void>
  enqueue: (trackIds: number[], placement: QueuePlacement) => Promise<void>
  playQueueItem: (index: number) => Promise<void>
  removeQueueItem: (index: number) => Promise<void>
  moveQueueItem: (fromIndex: number, toIndex: number) => Promise<void>
  clearQueue: () => Promise<void>
  play: () => Promise<void>
  pause: () => Promise<void>
  stop: () => Promise<void>
  next: () => Promise<void>
  previous: () => Promise<void>
  seek: (positionMs: number) => Promise<void>
  setVolume: (volume: number) => Promise<void>
  setMuted: (muted: boolean) => Promise<void>
  setMode: (mode: PlaybackMode) => Promise<void>
  refreshDevices: () => Promise<void>
  selectDevice: (id: string | null) => Promise<void>
  dismissDeviceNotice: () => void
}

let initPromise: Promise<void> | null = null
let listenersAttached = false

export const usePlaybackStore = create<PlaybackStore>((set) => ({
  ...INITIAL_STATE,
  initialized: false,
  devices: null,
  deviceEvent: null,
  queue: INITIAL_QUEUE,

  init: async () => {
    if (usePlaybackStore.getState().initialized) return
    if (initPromise) return initPromise

    initPromise = (async () => {
      const api = window.biu
      const [state, queue] = await Promise.all([api.playback.getState(), api.playback.getQueue()])
      set({ ...state, queue })
      if (!listenersAttached) {
        listenersAttached = true
        api.playback.onStateChanged((next) => {
          const previous = usePlaybackStore.getState()
          set({ ...next })
          if (
            next.upNextLength !== previous.upNextLength ||
            next.track?.id !== previous.track?.id
          ) {
            void usePlaybackStore
              .getState()
              .refreshQueue()
              .catch((error: unknown) => console.error('Failed to refresh playback queue', error))
          }
        })
        api.playback.onDeviceChanged((event) => {
          set({ deviceEvent: event })
          void usePlaybackStore
            .getState()
            .refreshDevices()
            .catch((error: unknown) => console.error('Failed to refresh output devices', error))
        })
      }
      set({ initialized: true })
    })().catch((error: unknown) => {
      initPromise = null
      throw error
    })

    return initPromise
  },

  refreshQueue: async () => {
    const queue = await window.biu.playback.getQueue()
    set({ queue })
  },

  playTrack: async (trackId, query) => {
    const state = await window.biu.playback.playTrack(trackId, query)
    set({ ...state })
  },

  playTrackIds: async (trackIds, startTrackId) => {
    const state = await window.biu.playback.playTrackIds(trackIds, startTrackId)
    set({ ...state })
    await usePlaybackStore.getState().refreshQueue()
  },

  playPlaylistTrack: async (playlistId, trackId, query) => {
    const state = await window.biu.playback.playPlaylistTrack(playlistId, trackId, query)
    set({ ...state })
  },

  enqueue: async (trackIds, placement) => {
    const state = await window.biu.playback.enqueue(trackIds, placement)
    set({ ...state })
    await usePlaybackStore.getState().refreshQueue()
  },

  playQueueItem: async (index) => {
    const state = await window.biu.playback.playQueueItem(index)
    set({ ...state })
    await usePlaybackStore.getState().refreshQueue()
  },

  removeQueueItem: async (index) => {
    const state = await window.biu.playback.removeQueueItem(index)
    set({ ...state })
    await usePlaybackStore.getState().refreshQueue()
  },

  moveQueueItem: async (fromIndex, toIndex) => {
    const state = await window.biu.playback.moveQueueItem(fromIndex, toIndex)
    set({ ...state })
    await usePlaybackStore.getState().refreshQueue()
  },

  clearQueue: async () => {
    const state = await window.biu.playback.clearQueue()
    set({ ...state })
    await usePlaybackStore.getState().refreshQueue()
  },

  play: async () => {
    const state = await window.biu.playback.play()
    set({ ...state })
  },

  pause: async () => {
    const state = await window.biu.playback.pause()
    set({ ...state })
  },

  stop: async () => {
    const state = await window.biu.playback.stop()
    set({ ...state })
  },

  next: async () => {
    const state = await window.biu.playback.next()
    set({ ...state })
  },

  previous: async () => {
    const state = await window.biu.playback.previous()
    set({ ...state })
  },

  seek: async (positionMs) => {
    const state = await window.biu.playback.seek(positionMs)
    set({ ...state })
  },

  setVolume: async (volume) => {
    const state = await window.biu.playback.setVolume(volume)
    set({ ...state })
  },

  setMuted: async (muted) => {
    const state = await window.biu.playback.setMuted(muted)
    set({ ...state })
  },

  setMode: async (mode) => {
    const state = await window.biu.playback.setMode(mode)
    set({ ...state })
  },

  refreshDevices: async () => {
    const devices = await window.biu.playback.getDevices()
    set({ devices })
  },

  selectDevice: async (id) => {
    const state = await window.biu.playback.selectDevice(id)
    set({ ...state })
    const devices = await window.biu.playback.getDevices()
    set({ devices })
  },

  dismissDeviceNotice: () => {
    set({ deviceEvent: null })
  }
}))
