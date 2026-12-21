import log from 'electron-log/main'
import type { PlaybackMode, Track } from '@shared/types'
import type { TrackQuery } from '@shared/library'
import type {
  EngineDeviceChanged,
  EngineDeviceList,
  EngineErrorInfo,
  EngineOutput,
  EngineOutputFormatChanged
} from '@shared/engine'
import type {
  PlaybackErrorInfo,
  PlaybackQueue,
  PlaybackState,
  QueuePlacement
} from '@shared/playback'
import type { PlaylistTrackQuery } from '@shared/playlist'
import type { ConfigStore } from './config-store'
import { EngineClient, EngineRequestError, type EngineExitInfo } from './engine-client'
import type { LibraryService } from './library-service'
import type { PlaylistService } from './playlist-service'
import type { QueueRepository } from './queue-repository'

type StateListener = (state: PlaybackState) => void
type DeviceListener = (event: EngineDeviceChanged) => void

const AUTO_SKIP_LIMIT = 8

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function toPlaybackError(error: unknown): PlaybackErrorInfo {
  if (error instanceof EngineRequestError) {
    return {
      code: error.code,
      message: error.message,
      recoverable: !['fileNotFound', 'unsupportedAudio', 'emptyFile'].includes(error.code)
    }
  }
  return {
    code: 'playbackError',
    message: error instanceof Error ? error.message : String(error),
    recoverable: true
  }
}

function fromEngineError(info: EngineErrorInfo): PlaybackErrorInfo {
  return {
    code: info.code,
    message: info.message,
    recoverable: info.recoverable && info.source !== 'output'
  }
}

export class PlaybackService {
  private readonly engine: EngineClient
  private readonly stateListeners = new Set<StateListener>()
  private readonly deviceListeners = new Set<DeviceListener>()

  private state: PlaybackState
  private queue: number[] = []
  private queueIndex = -1
  private upNext: number[] = []
  private currentOrigin: 'base' | 'queue' | null = null
  private readonly failedTrackIds = new Set<number>()
  private playToken = 0
  private autoSkipBudget = AUTO_SKIP_LIMIT
  private preferencesApplied = false
  private shuttingDown = false
  private recovering = false

  constructor(
    private readonly configStore: ConfigStore,
    private readonly library: LibraryService,
    private readonly playlistService: PlaylistService,
    private readonly queueRepository: QueueRepository,
    binaryPath: string,
    engineEnv?: NodeJS.ProcessEnv,
    engineOverride?: EngineClient
  ) {
    const config = configStore.get()
    this.state = {
      status: 'idle',
      track: null,
      positionMs: 0,
      durationMs: 0,
      volume: config.playback.volume,
      muted: config.playback.muted,
      mode: config.playback.mode,
      queueLength: 0,
      queueIndex: -1,
      upNextLength: 0,
      error: null,
      output: null
    }
    try {
      this.upNext = this.filterAvailableTracks(queueRepository.load())
    } catch (error) {
      log.warn('Failed to restore the playback queue', error)
    }
    this.state.upNextLength = this.upNext.length
    this.engine =
      engineOverride ??
      new EngineClient({
        binaryPath,
        env: engineEnv,
        log: (level, message) => {
          if (level === 'debug') {
            log.debug(`[engine] ${message}`)
          } else if (level === 'warn') {
            log.warn(`[engine] ${message}`)
          } else if (level === 'error') {
            log.error(`[engine] ${message}`)
          } else {
            log.info(`[engine] ${message}`)
          }
        }
      })
    this.attachEngineEvents()
  }

  getState(): PlaybackState {
    return { ...this.state }
  }

  getQueue(): PlaybackQueue {
    const upNext = this.upNext
      .map((trackId) => this.library.getTrack(trackId))
      .filter((track): track is Track => track !== null)
    return {
      current: this.state.track,
      upNext
    }
  }

  onStateChanged(listener: StateListener): () => void {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }

  onDeviceChanged(listener: DeviceListener): () => void {
    this.deviceListeners.add(listener)
    return () => this.deviceListeners.delete(listener)
  }

  async playTrack(trackId: number, query?: TrackQuery): Promise<PlaybackState> {
    this.failedTrackIds.clear()
    this.autoSkipBudget = AUTO_SKIP_LIMIT
    let ids: number[] = []
    try {
      ids = this.library.getTrackIds(query ?? {})
    } catch (error) {
      log.warn('Failed to build playback queue', error)
    }
    let index = ids.indexOf(trackId)
    if (index < 0) {
      ids = [trackId]
      index = 0
    }
    this.queue = ids
    this.queueIndex = index
    this.currentOrigin = 'base'
    if (this.state.mode === 'shuffle') {
      this.shuffleQueue()
    } else {
      this.syncQueueState()
    }
    await this.playQueueIndex(this.queueIndex)
    return this.getState()
  }

  async playTrackIds(trackIds: number[], startTrackId?: number): Promise<PlaybackState> {
    this.failedTrackIds.clear()
    this.autoSkipBudget = AUTO_SKIP_LIMIT
    const ids = this.filterAvailableTracks(trackIds)
    if (ids.length === 0) {
      return this.getState()
    }

    const requested = startTrackId === undefined ? ids[0] : startTrackId
    const index = ids.indexOf(requested)
    this.queue = ids
    this.queueIndex = index >= 0 ? index : 0
    this.currentOrigin = 'base'
    if (this.state.mode === 'shuffle') {
      this.shuffleQueue()
    } else {
      this.syncQueueState()
    }
    await this.playQueueIndex(this.queueIndex)
    return this.getState()
  }

  async playPlaylistTrack(
    playlistId: number,
    trackId: number,
    query?: PlaylistTrackQuery
  ): Promise<PlaybackState> {
    this.failedTrackIds.clear()
    this.autoSkipBudget = AUTO_SKIP_LIMIT
    let ids: number[] = []
    try {
      ids = this.playlistService.getTrackIds(playlistId, query ?? {})
    } catch (error) {
      log.warn('Failed to build playlist playback queue', error)
    }
    let index = ids.indexOf(trackId)
    if (index < 0) {
      ids = [trackId]
      index = 0
    }
    this.queue = ids
    this.queueIndex = index
    this.currentOrigin = 'base'
    if (this.state.mode === 'shuffle') {
      this.shuffleQueue()
    } else {
      this.syncQueueState()
    }
    await this.playQueueIndex(this.queueIndex)
    return this.getState()
  }

  async enqueue(trackIds: number[], placement: QueuePlacement): Promise<PlaybackState> {
    const ids = this.filterAvailableTracks(trackIds)
    if (placement === 'next') {
      this.upNext = [...ids, ...this.upNext]
    } else {
      this.upNext = [...this.upNext, ...ids]
    }
    this.persistQueue()
    this.syncQueueState()
    this.emitState()
    return this.getState()
  }

  async playQueueItem(index: number): Promise<PlaybackState> {
    if (!Number.isInteger(index) || index < 0 || index >= this.upNext.length) {
      return this.getState()
    }
    const [trackId] = this.upNext.splice(index, 1)
    if (trackId === undefined) {
      return this.getState()
    }
    this.failedTrackIds.clear()
    this.autoSkipBudget = AUTO_SKIP_LIMIT
    this.persistQueue()
    this.syncQueueState()
    await this.startTrack(trackId, 'queue')
    return this.getState()
  }

  async removeQueueItem(index: number): Promise<PlaybackState> {
    if (!Number.isInteger(index) || index < 0 || index >= this.upNext.length) {
      return this.getState()
    }
    this.upNext.splice(index, 1)
    this.persistQueue()
    this.syncQueueState()
    this.emitState()
    return this.getState()
  }

  async moveQueueItem(fromIndex: number, toIndex: number): Promise<PlaybackState> {
    if (
      !Number.isInteger(fromIndex) ||
      !Number.isInteger(toIndex) ||
      fromIndex < 0 ||
      fromIndex >= this.upNext.length
    ) {
      return this.getState()
    }
    const [trackId] = this.upNext.splice(fromIndex, 1)
    if (trackId === undefined) {
      return this.getState()
    }
    const target = clamp(toIndex, 0, this.upNext.length)
    this.upNext.splice(target, 0, trackId)
    this.persistQueue()
    this.syncQueueState()
    this.emitState()
    return this.getState()
  }

  async clearQueue(): Promise<PlaybackState> {
    if (this.upNext.length === 0) {
      return this.getState()
    }
    this.upNext = []
    this.persistQueue()
    this.syncQueueState()
    this.emitState()
    return this.getState()
  }

  async play(): Promise<PlaybackState> {
    if (this.state.status === 'playing' || this.state.status === 'loading') {
      return this.getState()
    }
    const hasBaseTrack = this.queueIndex >= 0 && this.queue[this.queueIndex] !== undefined
    const hasQueuedTrack = this.upNext.length > 0
    if (!hasBaseTrack && !hasQueuedTrack) {
      return this.getState()
    }
    if (this.state.status === 'paused') {
      await this.engine.play()
      this.state.status = 'playing'
      this.state.error = null
      this.emitState()
      return this.getState()
    }
    if (this.currentOrigin === 'queue' && this.state.track) {
      await this.startTrack(this.state.track.id, 'queue')
      return this.getState()
    }
    if (hasBaseTrack) {
      await this.playQueueIndex(this.queueIndex)
      return this.getState()
    }
    await this.playNextFromQueue()
    return this.getState()
  }

  async pause(): Promise<PlaybackState> {
    if (this.state.status !== 'playing') {
      return this.getState()
    }
    await this.engine.pause()
    this.state.status = 'paused'
    this.emitState()
    return this.getState()
  }

  async stop(): Promise<PlaybackState> {
    if (this.engine.running) {
      const result = await this.engine.stop()
      this.state.positionMs = result.positionMs ?? 0
    }
    this.state.status = this.queueIndex >= 0 ? 'stopped' : 'idle'
    this.state.error = null
    this.emitState()
    return this.getState()
  }

  async next(): Promise<PlaybackState> {
    if (this.upNext.length > 0) {
      await this.playNextFromQueue()
      return this.getState()
    }
    if (this.queue.length === 0) {
      return this.getState()
    }
    const next = this.findPlayableIndex(this.queueIndex)
    if (next === null) {
      return this.getState()
    }
    await this.playQueueIndex(next)
    return this.getState()
  }

  async previous(): Promise<PlaybackState> {
    if (!this.state.track) {
      return this.getState()
    }
    if (this.state.positionMs > 3000) {
      return this.seek(0)
    }
    if (this.queue.length === 0) {
      return this.seek(0)
    }
    const wrap = this.state.mode === 'repeat-all' || this.state.mode === 'shuffle'
    let previous = (this.queueIndex < 0 ? 0 : this.queueIndex) - 1
    if (previous < 0) {
      if (!wrap) {
        return this.seek(0)
      }
      previous = this.queue.length - 1
    }
    await this.playQueueIndex(previous)
    return this.getState()
  }

  async seek(positionMs: number): Promise<PlaybackState> {
    if (!this.state.track) {
      return this.getState()
    }
    const target = clamp(positionMs, 0, Math.max(this.state.durationMs, 0))
    const result = await this.engine.seek(target)
    this.state.positionMs = result.positionMs
    this.state.durationMs = result.durationMs
    this.emitState()
    return this.getState()
  }

  async setVolume(volume: number): Promise<PlaybackState> {
    const normalized = clamp(volume, 0, 1)
    this.state.volume = normalized
    this.persistPlayback({ volume: normalized })
    this.emitState()
    if (this.engine.running) {
      try {
        await this.engine.setVolume(normalized)
      } catch (error) {
        log.warn('Failed to apply volume to audio engine', error)
      }
    }
    return this.getState()
  }

  async setMuted(muted: boolean): Promise<PlaybackState> {
    this.state.muted = muted
    this.persistPlayback({ muted })
    this.emitState()
    if (this.engine.running) {
      try {
        await this.engine.setMute(muted)
      } catch (error) {
        log.warn('Failed to apply mute state to audio engine', error)
      }
    }
    return this.getState()
  }

  async setMode(mode: PlaybackMode): Promise<PlaybackState> {
    this.state.mode = mode
    if (mode === 'shuffle') {
      this.shuffleQueue()
    }
    this.persistPlayback({ mode })
    this.emitState()
    return this.getState()
  }

  async getDevices(): Promise<EngineDeviceList> {
    await this.ensureEngine()
    return this.engine.enumerateDevices()
  }

  async selectDevice(id: string | null): Promise<PlaybackState> {
    await this.ensureEngine()
    let target = id
    if (!target) {
      const devices = await this.engine.enumerateDevices()
      target =
        devices.devices.find((device) => device.isDefault)?.id ?? devices.devices[0]?.id ?? null
    }
    if (!target) {
      this.persistPlayback({ outputDeviceId: null })
      return this.getState()
    }
    const selection = await this.engine.selectDevice(target)
    this.persistPlayback({ outputDeviceId: id === null ? null : selection.deviceId })
    try {
      const engineState = await this.engine.getState()
      this.state.output = engineState.output
    } catch (error) {
      log.warn('Failed to refresh output state after device selection', error)
    }
    this.emitState()
    return this.getState()
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) {
      return
    }
    this.shuttingDown = true
    this.playToken += 1
    this.stateListeners.clear()
    this.deviceListeners.clear()
    await this.engine.shutdown().catch((error: unknown) => {
      log.warn('Failed to shut down audio engine', error)
    })
  }

  private attachEngineEvents(): void {
    this.engine.on('ready', (info) => {
      this.state.output = info.output
      this.emitState()
    })
    this.engine.on('outputFormatChanged', (event: EngineOutputFormatChanged) => {
      this.state.output = this.outputWithFormat(this.state.output, event)
      this.emitState()
    })
    this.engine.on('stateChanged', (event) => {
      if (this.shuttingDown) {
        return
      }
      if (this.state.status === 'loading' && event.state === 'stopped') {
        return
      }
      if (this.state.status === 'error' && event.state !== 'playing') {
        this.state.positionMs = event.positionMs
        this.state.durationMs = event.durationMs
        return
      }
      this.state.status = event.state
      this.state.positionMs = event.positionMs
      this.state.durationMs = event.durationMs
      this.emitState()
    })
    this.engine.on('position', (event) => {
      if (this.shuttingDown) {
        return
      }
      this.state.positionMs = event.positionMs
      this.state.durationMs = event.durationMs
      this.emitState()
    })
    this.engine.on('ended', () => {
      void this.handleEnded()
    })
    this.engine.on('engineError', (info) => {
      this.handleEngineError(info)
    })
    this.engine.on('deviceChanged', (event) => {
      if (this.shuttingDown) {
        return
      }
      for (const listener of this.deviceListeners) {
        listener(event)
      }
      void this.refreshOutput()
    })
    this.engine.on('exit', (info) => {
      this.handleEngineExit(info)
    })
    this.engine.on('protocolError', (error) => {
      log.warn('Audio engine protocol error', error)
    })
  }

  private outputWithFormat(
    output: EngineOutput | null,
    event: EngineOutputFormatChanged
  ): EngineOutput | null {
    if (!output) {
      return null
    }
    return {
      ...output,
      backend: event.backend,
      deviceId: event.deviceId,
      deviceName: event.deviceName,
      sampleRate: event.sampleRate,
      channels: event.channels,
      format: event.format
    }
  }

  private async refreshOutput(): Promise<void> {
    if (!this.engine.running) {
      return
    }
    try {
      const engineState = await this.engine.getState()
      this.state.output = engineState.output
      this.emitState()
    } catch (error) {
      log.debug('Failed to refresh output state', error)
    }
  }

  private handleEngineError(info: EngineErrorInfo): void {
    const error = fromEngineError(info)
    if (info.source === 'output') {
      log.warn(`Audio output error: ${info.message}`)
      return
    }
    if (this.state.status === 'loading') {
      return
    }
    if (!this.state.track) {
      return
    }
    if (this.state.status === 'error') {
      return
    }
    log.warn(`Audio engine error (${info.code}): ${info.message}`)
    this.handleTrackFailure(this.state.track.id, error)
  }

  private handleEngineExit(info: EngineExitInfo): void {
    this.preferencesApplied = false
    this.state.output = null
    if (this.shuttingDown) {
      return
    }
    const reconnectable =
      (this.state.status === 'playing' || this.state.status === 'paused') &&
      this.state.track !== null
    if (reconnectable) {
      if (this.recovering) {
        return
      }
      const positionMs = this.state.positionMs
      const shouldPlay = this.state.status === 'playing'
      this.state = {
        ...this.state,
        status: 'error',
        error: {
          code: 'engineExited',
          message: 'Audio engine stopped unexpectedly.',
          recoverable: true
        }
      }
      this.emitState()
      void this.recoverEngine(positionMs, shouldPlay)
      return
    }
    if (this.state.status === 'playing' || this.state.status === 'paused') {
      this.state = {
        ...this.state,
        status: 'error',
        error: {
          code: 'engineExited',
          message: 'Audio engine stopped unexpectedly.',
          recoverable: false
        }
      }
      this.emitState()
    }
    log.debug(`Audio engine exited (code ${String(info.code)}, signal ${String(info.signal)})`)
  }

  private async recoverEngine(positionMs: number, shouldPlay: boolean): Promise<void> {
    this.recovering = true
    const token = ++this.playToken
    try {
      await this.ensureEngine()
      if (token !== this.playToken || this.shuttingDown) {
        return
      }
      const track = this.state.track
      if (!track) {
        return
      }
      await this.engine.open(track.path)
      if (token !== this.playToken) {
        return
      }
      if (positionMs > 0) {
        await this.engine.seek(positionMs)
      }
      if (token !== this.playToken) {
        return
      }
      if (shouldPlay) {
        await this.engine.play()
      }
      this.state = {
        ...this.state,
        status: shouldPlay ? 'playing' : 'paused',
        error: null
      }
      this.emitState()
    } catch (error) {
      if (token !== this.playToken) {
        return
      }
      this.handleTrackFailure(this.state.track?.id ?? -1, toPlaybackError(error))
    } finally {
      this.recovering = false
    }
  }

  private async ensureEngine(): Promise<void> {
    const ready = await this.engine.start()
    if (!this.preferencesApplied) {
      await this.engine.setVolume(this.state.volume)
      await this.engine.setMute(this.state.muted)
      const savedDevice = this.configStore.get().playback.outputDeviceId
      if (savedDevice) {
        try {
          await this.engine.selectDevice(savedDevice)
        } catch (error) {
          log.warn('Failed to restore audio output device', error)
        }
      }
      this.preferencesApplied = true
    }
    try {
      const engineState = await this.engine.getState()
      this.state.output = engineState.output
    } catch (error) {
      this.state.output = ready.output
      log.debug('Failed to refresh output state after engine start', error)
    }
  }

  private async playQueueIndex(index: number): Promise<void> {
    if (index < 0 || index >= this.queue.length) {
      this.state.status = 'stopped'
      this.emitState()
      return
    }
    const trackId = this.queue[index]
    if (trackId === undefined) {
      return
    }
    await this.startTrack(trackId, 'base', index)
  }

  private async startTrack(
    trackId: number,
    origin: 'base' | 'queue',
    index?: number
  ): Promise<void> {
    const token = ++this.playToken
    if (origin === 'base' && index !== undefined) {
      this.queueIndex = index
    }
    this.currentOrigin = origin
    this.syncQueueState()

    const track = this.library.getTrack(trackId)
    if (!track) {
      this.handleTrackFailure(trackId, {
        code: 'trackNotFound',
        message: 'The selected track is no longer in the library.',
        recoverable: false
      })
      return
    }

    this.state = {
      ...this.state,
      status: 'loading',
      track,
      positionMs: 0,
      durationMs: track.durationMs,
      queueLength: this.queue.length,
      queueIndex: this.queueIndex,
      upNextLength: this.upNext.length,
      error: null
    }
    this.emitState()

    try {
      await this.ensureEngine()
      if (token !== this.playToken) {
        return
      }
      const engineTrack = await this.engine.open(track.path)
      if (token !== this.playToken) {
        return
      }
      this.state.durationMs = engineTrack.durationMs
      await this.engine.play()
      if (token !== this.playToken) {
        return
      }
      this.state.status = 'playing'
      this.state.error = null
      this.autoSkipBudget = AUTO_SKIP_LIMIT
      this.emitState()
    } catch (error) {
      if (token !== this.playToken) {
        return
      }
      this.handleTrackFailure(trackId, toPlaybackError(error))
    }
  }

  private async playNextFromQueue(): Promise<void> {
    const trackId = this.upNext.shift()
    if (trackId === undefined) {
      return
    }
    this.persistQueue()
    this.syncQueueState()
    await this.startTrack(trackId, 'queue')
  }

  private async handleEnded(): Promise<void> {
    if (this.shuttingDown || !this.state.track) {
      return
    }
    if (this.upNext.length > 0) {
      await this.playNextFromQueue()
      return
    }
    if (this.state.mode === 'repeat-one') {
      const result = await this.engine.seek(0)
      await this.engine.play()
      this.state.positionMs = result.positionMs
      this.state.durationMs = result.durationMs
      this.state.status = 'playing'
      this.emitState()
      return
    }
    const next = this.findPlayableIndex(this.queueIndex)
    if (next !== null) {
      await this.playQueueIndex(next)
      return
    }
    this.state.status = 'stopped'
    this.state.positionMs = this.state.durationMs
    this.emitState()
  }

  private handleTrackFailure(trackId: number, error: PlaybackErrorInfo): void {
    if (trackId < 1) {
      this.stopAfterFailure()
      return
    }
    if (this.failedTrackIds.has(trackId)) {
      return
    }
    this.failedTrackIds.add(trackId)
    this.state = {
      ...this.state,
      status: 'error',
      error
    }
    this.emitState()

    if (this.autoSkipBudget <= 0) {
      this.stopAfterFailure()
      return
    }
    if (this.upNext.length > 0) {
      this.autoSkipBudget -= 1
      void this.playNextFromQueue()
      return
    }
    const next = this.findPlayableIndex(this.queueIndex)
    if (next === null) {
      this.stopAfterFailure()
      return
    }
    this.autoSkipBudget -= 1
    void this.playQueueIndex(next)
  }

  private stopAfterFailure(): void {
    if (this.engine.running) {
      void this.engine.stop().catch(() => undefined)
    }
    this.state.status = 'error'
    this.emitState()
  }

  private findPlayableIndex(fromIndex: number): number | null {
    if (this.queue.length === 0) {
      return null
    }
    const wrap = this.state.mode === 'repeat-all' || this.state.mode === 'shuffle'
    if (this.queue.length === 1) {
      const trackId = this.queue[0]
      if (trackId === undefined || this.failedTrackIds.has(trackId)) {
        return null
      }
      if (fromIndex < 0) {
        return 0
      }
      return wrap ? 0 : null
    }
    if (fromIndex < 0) {
      for (let index = 0; index < this.queue.length; index += 1) {
        const trackId = this.queue[index]
        if (trackId !== undefined && !this.failedTrackIds.has(trackId)) {
          return index
        }
      }
      return null
    }
    for (let step = 1; step < this.queue.length; step += 1) {
      let index = fromIndex + step
      if (index >= this.queue.length) {
        if (!wrap) {
          return null
        }
        index %= this.queue.length
      }
      const trackId = this.queue[index]
      if (trackId !== undefined && !this.failedTrackIds.has(trackId)) {
        return index
      }
    }
    return null
  }

  private shuffleQueue(): void {
    if (this.queue.length <= 1) {
      return
    }
    const hasCurrent = this.currentOrigin === 'base' && this.queueIndex >= 0
    const currentId = hasCurrent ? this.queue[this.queueIndex] : undefined
    const rest = this.queue.filter((_, index) => !(hasCurrent && index === this.queueIndex))
    for (let index = rest.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1))
      const value = rest[index]
      const other = rest[swapIndex]
      if (value === undefined || other === undefined) {
        continue
      }
      rest[index] = other
      rest[swapIndex] = value
    }
    if (currentId !== undefined) {
      this.queue = [currentId, ...rest]
      this.queueIndex = 0
    } else {
      this.queue = rest
      this.queueIndex = -1
    }
    this.syncQueueState()
  }

  private filterAvailableTracks(trackIds: number[]): number[] {
    return trackIds.filter(
      (trackId) =>
        Number.isInteger(trackId) && trackId > 0 && this.library.getTrack(trackId) !== null
    )
  }

  private persistQueue(): void {
    try {
      this.queueRepository.save(this.upNext)
    } catch (error) {
      log.warn('Failed to persist the playback queue', error)
    }
  }

  private syncQueueState(): void {
    this.state.queueLength = this.queue.length
    this.state.queueIndex = this.queueIndex
    this.state.upNextLength = this.upNext.length
  }

  private persistPlayback(patch: {
    volume?: number
    muted?: boolean
    mode?: PlaybackMode
    outputDeviceId?: string | null
  }): void {
    try {
      this.configStore.update({ playback: patch })
    } catch (error) {
      log.warn('Failed to persist playback settings', error)
    }
  }

  private emitState(): void {
    const snapshot = this.getState()
    for (const listener of this.stateListeners) {
      listener(snapshot)
    }
  }
}
