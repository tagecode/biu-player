import { create } from 'zustand'
import type {
  LibraryDirectory,
  LibraryImportResult,
  LibrarySummary,
  ScanProgress
} from '@shared/library'

const EMPTY_SUMMARY: LibrarySummary = {
  tracks: 0,
  albums: 0,
  artists: 0,
  directories: 0,
  missing: 0
}

const IDLE_PROGRESS: ScanProgress = {
  phase: 'idle',
  active: false,
  directoryId: null,
  directoryPath: null,
  currentPath: null,
  filesScanned: 0,
  tracksFound: 0,
  errors: 0,
  startedAt: null,
  finishedAt: null,
  message: null
}

interface LibraryState {
  directories: LibraryDirectory[]
  summary: LibrarySummary
  progress: ScanProgress
  revision: number
  initialized: boolean
  loading: boolean
  error: string | null
  init: () => Promise<void>
  refresh: () => Promise<void>
  addDirectories: (paths: string[]) => Promise<LibraryDirectory[]>
  importPaths: (paths: string[]) => Promise<LibraryImportResult>
  removeDirectory: (id: number) => Promise<void>
  startScan: () => Promise<ScanProgress>
  pauseScan: () => Promise<void>
  resumeScan: () => Promise<void>
  cancelScan: () => Promise<void>
}

let initPromise: Promise<void> | null = null
let listenersAttached = false

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  directories: [],
  summary: EMPTY_SUMMARY,
  progress: IDLE_PROGRESS,
  revision: 0,
  initialized: false,
  loading: false,
  error: null,

  init: async () => {
    if (get().initialized) return
    if (initPromise) return initPromise

    initPromise = (async () => {
      const api = window.biu
      if (!api) throw new Error('Preload API unavailable')

      if (!listenersAttached) {
        listenersAttached = true
        api.library.onProgress((progress) => set({ progress }))
        api.library.onChanged(() => {
          void get()
            .refresh()
            .catch(() => undefined)
        })
      }

      await get().refresh()
      set({ initialized: true })
    })().catch((error: unknown) => {
      initPromise = null
      set({ loading: false, error: messageOf(error) })
      throw error
    })

    return initPromise
  },

  refresh: async () => {
    const api = window.biu
    set({ loading: true, error: null })
    try {
      const [directories, summary, progress] = await Promise.all([
        api.library.getDirectories(),
        api.library.getSummary(),
        api.library.getProgress()
      ])
      set((state) => ({
        directories,
        summary,
        progress,
        loading: false,
        revision: state.revision + 1
      }))
    } catch (error) {
      set({ loading: false, error: messageOf(error) })
      throw error
    }
  },

  addDirectories: async (paths) => {
    const api = window.biu
    set({ error: null })
    try {
      const added = await api.library.addDirectories(paths)
      await get().refresh()
      await get().startScan()
      return added
    } catch (error) {
      set({ error: messageOf(error) })
      throw error
    }
  },

  importPaths: async (paths) => {
    set({ error: null })
    try {
      const result = await window.biu.library.importPaths(paths)
      await get().refresh()
      return result
    } catch (error) {
      set({ error: messageOf(error) })
      throw error
    }
  },

  removeDirectory: async (id) => {
    set({ error: null })
    try {
      await window.biu.library.removeDirectory(id)
      await get().refresh()
    } catch (error) {
      set({ error: messageOf(error) })
      throw error
    }
  },

  startScan: async () => {
    set({ error: null })
    try {
      const progress = await window.biu.library.startScan()
      set({ progress })
      return progress
    } catch (error) {
      set({ error: messageOf(error) })
      throw error
    }
  },

  pauseScan: async () => {
    set({ progress: await window.biu.library.pauseScan() })
  },

  resumeScan: async () => {
    set({ progress: await window.biu.library.resumeScan() })
  },

  cancelScan: async () => {
    set({ progress: await window.biu.library.cancelScan() })
  }
}))
