import { Worker } from 'node:worker_threads'
import { realpathSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import log from 'electron-log/main'
import { AUDIO_EXTENSIONS } from '@shared/library'
import type {
  LibraryDirectory,
  LibraryGroup,
  LibraryGroupView,
  LibraryImportResult,
  LibrarySummary,
  ScanProgress,
  TrackListResult,
  TrackQuery
} from '@shared/library'
import type { Track } from '@shared/types'
import type { LibraryRepository } from './library-repository'
import { parseTrackMetadata } from './metadata'
import type {
  KnownFile,
  ScanRoot,
  ScanWorkerCommand,
  ScanWorkerData,
  ScanWorkerMessage,
  ScannedTrack
} from './scanner-types'

interface RootState extends ScanRoot {
  initialPaths: Set<string>
  initialMissing: Set<string>
  seenPaths: Set<string>
}

type ProgressListener = (progress: ScanProgress) => void
type ChangedListener = () => void

const AUDIO_EXTENSION_SET = new Set<string>(AUDIO_EXTENSIONS)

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

export interface LibraryServiceOptions {
  workerPath: string
  getExcludeHidden: () => boolean
  getExcludeDirectories: () => string[]
  createWorker?: (workerPath: string, workerData: ScanWorkerData) => Worker
}

export class LibraryService {
  private progress: ScanProgress = { ...IDLE_PROGRESS }
  private worker: Worker | null = null
  private roots = new Map<number, RootState>()
  private readonly progressListeners = new Set<ProgressListener>()
  private readonly changedListeners = new Set<ChangedListener>()
  private finished = false

  constructor(
    private readonly repository: LibraryRepository,
    private readonly options: LibraryServiceOptions
  ) {}

  getProgress(): ScanProgress {
    return { ...this.progress }
  }

  onProgress(listener: ProgressListener): () => void {
    this.progressListeners.add(listener)
    return () => this.progressListeners.delete(listener)
  }

  onChanged(listener: ChangedListener): () => void {
    this.changedListeners.add(listener)
    return () => this.changedListeners.delete(listener)
  }

  getDirectories(): LibraryDirectory[] {
    return this.repository.getDirectories()
  }

  getSummary(): LibrarySummary {
    return this.repository.getSummary()
  }

  getGroups(view: LibraryGroupView, search: string): LibraryGroup[] {
    return this.repository.getGroups(view, search)
  }

  queryTracks(query: TrackQuery): TrackListResult {
    return this.repository.queryTracks(query)
  }

  getTrack(id: number): Track | null {
    return this.repository.getTrack(id)
  }

  getTrackIds(query: TrackQuery): number[] {
    return this.repository.getTrackIds(query)
  }

  async importPaths(paths: string[]): Promise<LibraryImportResult> {
    if (this.progress.active) {
      throw new Error('Library scan is already running')
    }

    const explicitDirectoryIds = new Set<number>()
    const explicitDirectories: LibraryDirectory[] = []
    const addedIds = new Set<number>()
    const duplicateIds = new Set<number>()
    let filesImported = 0
    let filesSkipped = 0

    for (const input of paths) {
      if (typeof input !== 'string' || !input.trim()) {
        filesSkipped += 1
        continue
      }

      let canonical: string
      let info: Awaited<ReturnType<typeof stat>>
      try {
        canonical = await realpath(input)
        info = await stat(canonical)
      } catch {
        filesSkipped += 1
        continue
      }

      if (info.isDirectory()) {
        try {
          const directory = this.repository.addDirectory(canonical)
          if (!explicitDirectoryIds.has(directory.id)) {
            explicitDirectoryIds.add(directory.id)
            explicitDirectories.push(directory)
          }
        } catch (error) {
          log.warn(`Failed to import directory: ${canonical}`, error)
          filesSkipped += 1
        }
        continue
      }

      const extension = extname(canonical).slice(1).toLowerCase()
      if (!info.isFile() || !AUDIO_EXTENSION_SET.has(extension)) {
        filesSkipped += 1
        continue
      }

      try {
        const directory = this.repository.addDirectory(dirname(canonical))
        const existed = this.repository.getTrackByPath(canonical)
        const track = await parseTrackMetadata(directory.id, canonical, info)
        this.repository.upsertTracks([track])
        const stored = this.repository.getTrackByPath(canonical)
        if (stored) {
          if (existed) duplicateIds.add(stored.id)
          else addedIds.add(stored.id)
        }
        filesImported += 1
      } catch (error) {
        log.warn(`Failed to import audio file: ${canonical}`, error)
        filesSkipped += 1
      }
    }

    let scan: ScanProgress | null = null
    if (explicitDirectoryIds.size > 0) {
      const beforeIds = new Set<number>()
      for (const directoryId of explicitDirectoryIds) {
        for (const trackId of this.repository.getPresentTrackIdsByDirectories([directoryId])) {
          beforeIds.add(trackId)
        }
      }
      this.startScan([...explicitDirectoryIds])
      scan = await this.waitForScanCompletion()
      for (const directoryId of explicitDirectoryIds) {
        for (const trackId of this.repository.getPresentTrackIdsByDirectories([directoryId])) {
          if (addedIds.has(trackId) || duplicateIds.has(trackId)) continue
          if (beforeIds.has(trackId)) duplicateIds.add(trackId)
          else addedIds.add(trackId)
        }
      }
    }

    const trackIds = new Set<number>([...addedIds, ...duplicateIds])

    if (explicitDirectories.length > 0 || filesImported > 0) {
      this.emitChanged()
    }

    return {
      trackIds: [...trackIds],
      added: addedIds.size,
      duplicates: duplicateIds.size,
      filesImported,
      filesSkipped,
      directories: explicitDirectories,
      scan
    }
  }

  async addDirectories(paths: string[]): Promise<LibraryDirectory[]> {
    if (this.progress.active) {
      throw new Error('Library scan is already running')
    }
    const normalized = new Set<string>()
    for (const input of paths) {
      if (typeof input !== 'string' || !input.trim()) continue
      const canonical = await realpath(input)
      const info = await stat(canonical)
      if (!info.isDirectory()) {
        throw new Error(`Not a directory: ${input}`)
      }
      normalized.add(canonical)
    }

    const directories: LibraryDirectory[] = []
    for (const path of normalized) {
      directories.push(this.repository.addDirectory(path))
    }
    if (directories.length > 0) {
      this.emitChanged()
    }
    return directories
  }

  removeDirectory(id: number): void {
    if (this.progress.active) {
      throw new Error('Library scan is already running')
    }
    this.repository.removeDirectory(id)
    this.emitChanged()
  }

  private resolveExcludedDirectories(): string[] {
    return this.options.getExcludeDirectories().flatMap((directory) => {
      if (!directory.trim()) return []
      try {
        return [realpathSync.native(directory)]
      } catch {
        return [resolve(directory)]
      }
    })
  }

  startScan(directoryIds?: number[]): ScanProgress {
    if (this.progress.active) {
      return this.getProgress()
    }

    const allDirectories = this.repository.getDirectories()
    const directories = directoryIds
      ? [...new Set(directoryIds)]
          .map((id) => allDirectories.find((directory) => directory.id === id))
          .filter((directory): directory is LibraryDirectory => directory !== undefined)
      : allDirectories
    if (directories.length === 0) {
      this.progress = {
        ...IDLE_PROGRESS,
        phase: 'completed',
        finishedAt: Date.now()
      }
      this.emitProgress()
      return this.getProgress()
    }

    this.roots = new Map()
    const roots: ScanWorkerData['roots'] = []
    for (const directory of directories) {
      const trackIndex = this.repository.getTrackIndex(directory.id)
      const knownFiles: Record<string, KnownFile> = {}
      const state: RootState = {
        directoryId: directory.id,
        path: directory.path,
        initialPaths: new Set(),
        initialMissing: new Set(),
        seenPaths: new Set()
      }
      for (const track of trackIndex) {
        knownFiles[track.path] = {
          mtimeMs: track.mtime_ms,
          fileSize: track.file_size
        }
        state.initialPaths.add(track.path)
        if (track.missing) {
          state.initialMissing.add(track.path)
        }
      }
      this.roots.set(directory.id, state)
      roots.push({ directoryId: directory.id, path: directory.path, knownFiles })
    }

    const workerData: ScanWorkerData = {
      roots,
      excludeHidden: this.options.getExcludeHidden(),
      excludeDirectories: this.resolveExcludedDirectories()
    }
    this.finished = false
    this.progress = {
      phase: 'scanning',
      active: true,
      directoryId: directories[0].id,
      directoryPath: directories[0].path,
      currentPath: null,
      filesScanned: 0,
      tracksFound: 0,
      errors: 0,
      startedAt: Date.now(),
      finishedAt: null,
      message: null
    }
    this.emitProgress()

    try {
      const worker = this.options.createWorker
        ? this.options.createWorker(this.options.workerPath, workerData)
        : new Worker(this.options.workerPath, { workerData })
      this.worker = worker
      worker.on('message', (message: ScanWorkerMessage) => this.handleMessage(message))
      worker.on('error', (error) => {
        this.fail(error)
      })
      worker.on('exit', (code) => {
        if (!this.finished) {
          this.fail(new Error(`Library scanner exited unexpectedly with code ${code}`))
        }
      })
    } catch (error) {
      this.fail(error)
    }

    return this.getProgress()
  }

  pauseScan(): ScanProgress {
    if (!this.worker || this.progress.phase !== 'scanning') {
      return this.getProgress()
    }
    this.postCommand({ type: 'pause' })
    this.progress = { ...this.progress, phase: 'paused' }
    this.emitProgress()
    return this.getProgress()
  }

  resumeScan(): ScanProgress {
    if (!this.worker || this.progress.phase !== 'paused') {
      return this.getProgress()
    }
    this.postCommand({ type: 'resume' })
    this.progress = { ...this.progress, phase: 'scanning' }
    this.emitProgress()
    return this.getProgress()
  }

  cancelScan(): ScanProgress {
    if (!this.worker) {
      return this.getProgress()
    }
    this.postCommand({ type: 'cancel' })
    return this.getProgress()
  }

  dispose(): void {
    if (this.worker) {
      this.finished = true
      this.postCommand({ type: 'cancel' })
      void this.worker.terminate()
      this.worker = null
    }
    this.progress = { ...this.progress, active: false, phase: 'idle' }
  }

  private handleMessage(message: ScanWorkerMessage): void {
    switch (message.type) {
      case 'tracks':
        this.repository.upsertTracks(message.tracks)
        this.markSeen(message.tracks.map((track) => track.path))
        break
      case 'unchanged':
        this.markSeen(message.paths)
        break
      case 'issue':
        log.warn(`Library scan issue at ${message.path}: ${message.message}`)
        this.markSeen([message.path])
        this.progress = { ...this.progress, errors: this.progress.errors + 1 }
        break
      case 'progress':
        this.progress = {
          ...this.progress,
          directoryId: message.directoryId,
          directoryPath: this.roots.get(message.directoryId)?.path ?? null,
          currentPath: message.currentPath,
          filesScanned: message.filesScanned,
          tracksFound: message.tracksFound,
          errors: message.errors
        }
        this.emitProgress()
        break
      case 'directory-done':
        this.finishDirectory(message.directoryId, message.lastScannedAt, message.complete)
        break
      case 'done':
        this.finishScan(message)
        break
    }
  }

  private finishDirectory(directoryId: number, lastScannedAt: number, complete: boolean): void {
    const state = this.roots.get(directoryId)
    if (!state) return

    if (complete) {
      const missing = [...state.initialPaths].filter((path) => !state.seenPaths.has(path))
      this.repository.markMissing(missing)
      this.repository.updateDirectoryScan(directoryId, lastScannedAt)
    }

    const present = [...state.initialMissing].filter((path) => state.seenPaths.has(path))
    this.repository.markPresent(present)
    this.markChanged()
    state.initialPaths.clear()
    state.initialMissing.clear()
    state.seenPaths.clear()
  }

  private finishScan(message: Extract<ScanWorkerMessage, { type: 'done' }>): void {
    if (this.finished) return
    this.finished = true
    this.progress = {
      ...this.progress,
      phase: message.cancelled ? 'cancelled' : 'completed',
      active: false,
      currentPath: null,
      filesScanned: message.filesScanned,
      tracksFound: message.tracksFound,
      errors: message.errors,
      finishedAt: message.finishedAt,
      message: null
    }
    this.emitProgress()
    this.emitChanged()
    this.worker?.terminate()
    this.worker = null
  }

  private fail(error: unknown): void {
    if (this.finished) return
    this.finished = true
    const message = error instanceof Error ? error.message : String(error)
    log.error('Library scan failed', error)
    this.progress = {
      ...this.progress,
      phase: 'error',
      active: false,
      currentPath: null,
      finishedAt: Date.now(),
      message
    }
    this.emitProgress()
    this.worker?.terminate()
    this.worker = null
  }

  private markSeen(paths: string[]): void {
    for (const path of paths) {
      for (const state of this.roots.values()) {
        if (state.initialPaths.has(path)) {
          state.seenPaths.add(path)
        }
      }
    }
  }

  private markChanged(): void {
    this.emitChanged()
  }

  private postCommand(command: ScanWorkerCommand): void {
    this.worker?.postMessage(command)
  }

  private waitForScanCompletion(): Promise<ScanProgress> {
    if (!this.progress.active) {
      return Promise.resolve(this.getProgress())
    }
    return new Promise((resolve) => {
      const off = this.onProgress((progress) => {
        if (!progress.active && progress.phase !== 'idle') {
          off()
          resolve(progress)
        }
      })
    })
  }

  private emitProgress(): void {
    const snapshot = this.getProgress()
    for (const listener of this.progressListeners) {
      listener(snapshot)
    }
  }

  private emitChanged(): void {
    for (const listener of this.changedListeners) {
      listener()
    }
  }
}

export type { ScannedTrack }
