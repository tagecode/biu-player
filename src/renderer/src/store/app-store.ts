import { create } from 'zustand'
import { DEFAULT_CONFIG } from '@shared/config'
import type { AppConfig, AppInfo, DeepPartial, LibraryView, WindowState } from '@shared/types'

interface AppState {
  config: AppConfig
  appInfo: AppInfo | null
  windowState: WindowState
  initialized: boolean
  loading: boolean
  error: string | null
  settingsOpen: boolean
  init: () => Promise<void>
  updateConfig: (patch: DeepPartial<AppConfig>) => Promise<AppConfig>
  setSettingsOpen: (open: boolean) => void
  setLibraryView: (view: LibraryView) => Promise<void>
  toggleSidebar: () => Promise<void>
  toggleLyrics: () => Promise<void>
  minimizeWindow: () => Promise<void>
  toggleMaximizeWindow: () => Promise<void>
  closeWindow: () => Promise<void>
}

let initPromise: Promise<void> | null = null

export const useAppStore = create<AppState>((set, get) => ({
  config: DEFAULT_CONFIG,
  appInfo: null,
  windowState: {
    isMaximized: false,
    isAlwaysOnTop: false,
    opacity: 1
  },
  initialized: false,
  loading: true,
  error: null,
  settingsOpen: false,

  init: async () => {
    if (get().initialized) return
    if (initPromise) return initPromise

    set({ loading: true, error: null })

    initPromise = (async () => {
      const api = window.biu
      if (!api) {
        throw new Error('Preload API unavailable')
      }

      const [appInfo, config, windowState] = await Promise.all([
        api.app.getInfo(),
        api.config.get(),
        api.window.getState()
      ])

      set({
        appInfo,
        config,
        windowState,
        initialized: true,
        loading: false,
        error: null
      })

      api.config.onChanged((nextConfig) => {
        set({ config: nextConfig })
      })
      api.window.onStateChanged((nextState) => {
        set({ windowState: nextState })
      })
    })().catch((error: unknown) => {
      initPromise = null
      set({
        loading: false,
        error: error instanceof Error ? error.message : String(error)
      })
      throw error
    })

    return initPromise
  },

  updateConfig: async (patch) => {
    const config = await window.biu.config.update(patch)
    set({ config })
    return config
  },

  setSettingsOpen: (open) => set({ settingsOpen: open }),

  setLibraryView: async (view) => {
    await get().updateConfig({ layout: { libraryView: view } })
  },

  toggleSidebar: async () => {
    const { config, updateConfig } = get()
    await updateConfig({ layout: { showSidebar: !config.layout.showSidebar } })
  },

  toggleLyrics: async () => {
    const { config, updateConfig } = get()
    await updateConfig({ layout: { showLyrics: !config.layout.showLyrics } })
  },

  minimizeWindow: async () => {
    await window.biu.window.minimize()
  },

  toggleMaximizeWindow: async () => {
    await window.biu.window.toggleMaximize()
  },

  closeWindow: async () => {
    await window.biu.window.close()
  }
}))
