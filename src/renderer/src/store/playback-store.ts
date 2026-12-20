import { create } from 'zustand'
import type { PlaybackMode } from '@shared/types'
import type { TrackQuery } from '@shared/library'
import type { PlaybackState } from '@shared/playback'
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
  error: null,
  output: null
}

interface PlaybackStore extends PlaybackState {
  initialized: boolean
  devices: EngineDeviceList | null
  deviceEvent: EngineDeviceChanged | null
  init: () => Promise<void>
  playTrack: (trackId: number, query?: TrackQuery) => Promise<void>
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

  init: async () => {
    if (usePlaybackStore.getState().initialized) return
    if (initPromise) return initPromise

    initPromise = (async () => {
      const api = window.biu
      const state = await api.playback.getState()
      set({ ...state })
      if (!listenersAttached) {
        listenersAttached = true
        api.playback.onStateChanged((next) => {
          set({ ...next })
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

  playTrack: async (trackId, query) => {
    const state = await window.biu.playback.playTrack(trackId, query)
    set({ ...state })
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
