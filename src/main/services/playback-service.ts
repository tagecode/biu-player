import log from 'electron-log/main'
import type { PlaybackMode } from '@shared/types'
import type { TrackQuery } from '@shared/library'
import type {
  EngineDeviceChanged,
  EngineDeviceList,
  EngineErrorInfo,
  EngineOutput,
  EngineOutputFormatChanged
} from '@shared/engine'
import type { PlaybackErrorInfo, PlaybackState } from '@shared/playback'
import type { ConfigStore } from './config-store'
import { EngineClient, EngineRequestError, type EngineExitInfo } from './engine-client'
import type { LibraryService } from './library-service'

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
  private readonly failedTrackIds = new Set<number>()
  private playToken = 0
  private autoSkipBudget = AUTO_SKIP_LIMIT
  private preferencesApplied = false
  private shuttingDown = false
  private recovering = false

  constructor(
    private readonly configStore: ConfigStore,
    private readonly library: LibraryService,
    binaryPath: string,
    engineEnv?: NodeJS.ProcessEnv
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
      error: null,
      output: null
    }
    this.engine = new EngineClient({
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
    this.state.queueLength = ids.length
    this.state.queueIndex = index
    await this.playQueueIndex(index)
    return this.getState()
  }

  async play(): Promise<PlaybackState> {
    if (this.queueIndex < 0 || !this.queue[this.queueIndex]) {
      return this.getState()
    }
    if (this.state.status === 'playing' || this.state.status === 'loading') {
      return this.getState()
    }
    if (this.state.status === 'paused') {
      await this.engine.play()
      this.state.status = 'playing'
      this.state.error = null
      this.emitState()
      return this.getState()
    }
    await this.playQueueIndex(this.queueIndex)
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
    if (this.queueIndex < 0) {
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
    if (this.queueIndex < 0) {
      return this.getState()
    }
    if (this.state.positionMs > 3000) {
      return this.seek(0)
    }
    const wrap = this.state.mode === 'repeat-all' || this.state.mode === 'shuffle'
    let previous = this.queueIndex - 1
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
    if (!this.state.track || this.queueIndex < 0) {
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
    if (!this.state.track || this.queueIndex < 0) {
      return
    }
    if (this.state.status === 'error') {
      return
    }
    log.warn(`Audio engine error (${info.code}): ${info.message}`)
    this.handleTrackFailure(this.queueIndex, error)
  }

  private handleEngineExit(info: EngineExitInfo): void {
    this.preferencesApplied = false
    this.state.output = null
    if (this.shuttingDown) {
      return
    }
    const reconnectable =
      (this.state.status === 'playing' || this.state.status === 'paused') &&
      this.state.track !== null &&
      this.queueIndex >= 0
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
      this.handleTrackFailure(this.queueIndex, toPlaybackError(error))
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
    this.state.output = ready.output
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
    const track = this.library.getTrack(trackId)
    if (!track) {
      this.handleTrackFailure(index, {
        code: 'trackNotFound',
        message: 'The selected track is no longer in the library.',
        recoverable: false
      })
      return
    }

    const token = ++this.playToken
    this.queueIndex = index
    this.state = {
      ...this.state,
      status: 'loading',
      track,
      positionMs: 0,
      durationMs: track.durationMs,
      queueLength: this.queue.length,
      queueIndex: index,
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
      this.handleTrackFailure(index, toPlaybackError(error))
    }
  }

  private async handleEnded(): Promise<void> {
    if (this.shuttingDown || this.queueIndex < 0) {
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

  private handleTrackFailure(index: number, error: PlaybackErrorInfo): void {
    const trackId = this.queue[index]
    if (trackId === undefined) {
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
    const next = this.findPlayableIndex(index)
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
    if (this.queue.length <= 1) {
      return null
    }
    const wrap = this.state.mode === 'repeat-all' || this.state.mode === 'shuffle'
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
    const currentId = this.queue[this.queueIndex]
    const rest = this.queue.filter((_, index) => index !== this.queueIndex)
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
    const hasCurrent = currentId !== undefined && this.queueIndex >= 0
    this.queue = hasCurrent ? [currentId, ...rest] : rest
    this.queueIndex = hasCurrent ? 0 : -1
    this.state.queueLength = this.queue.length
    this.state.queueIndex = this.queueIndex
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
