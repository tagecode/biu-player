import { describe, expect, it, vi } from 'vitest'
import type { EngineClient } from '../../src/main/services/engine-client'
import { EngineRequestError } from '../../src/main/services/engine-client'
import { PlaybackService } from '../../src/main/services/playback-service'
import type { ConfigStore } from '../../src/main/services/config-store'
import type { LibraryService } from '../../src/main/services/library-service'
import type { PlaylistService } from '../../src/main/services/playlist-service'
import type { QueueRepository } from '../../src/main/services/queue-repository'
import { DEFAULT_CONFIG } from '../../src/shared/config'
import type {
  EngineDeviceList,
  EngineDeviceSelection,
  EngineOutput,
  EngineReady,
  EngineState,
  EngineTrack
} from '../../src/shared/engine'
import type { PlaybackState } from '../../src/shared/playback'
import type { DeepPartial, AppConfig, Track } from '../../src/shared/types'

const OUTPUT: EngineOutput = {
  backend: 'null',
  available: true,
  deviceId: 'null-default',
  deviceName: 'Null Output',
  selectedDeviceId: 'null-default',
  sampleRate: 48000,
  channels: 2,
  format: 's16'
}

function makeTrack(id: number): Track {
  return {
    id,
    path: `/music/${id}.wav`,
    filename: `${id}.wav`,
    title: `Track ${id}`,
    artist: `Artist ${id}`,
    album: `Album ${id}`,
    albumArtist: `Artist ${id}`,
    genre: '',
    year: 2024,
    trackNo: id,
    discNo: 1,
    durationMs: id * 1000,
    format: 'wav',
    sampleRate: 44100,
    bitDepth: 16,
    channels: 2,
    bitrate: 1411,
    fileSize: 1024,
    mtimeMs: 1,
    addedAt: 1,
    missing: false
  }
}

class FakeConfigStore {
  private config: AppConfig = structuredClone(DEFAULT_CONFIG)
  readonly updates: Array<DeepPartial<AppConfig>> = []

  get(): AppConfig {
    return this.config
  }

  update(patch: DeepPartial<AppConfig>): AppConfig {
    this.updates.push(patch)
    this.config = {
      ...this.config,
      ...patch,
      playback: { ...this.config.playback, ...(patch.playback ?? {}) }
    } as AppConfig
    return this.config
  }
}

class FakeLibrary {
  readonly tracks = new Map<number, Track>()
  readonly order: number[]

  constructor(ids: number[]) {
    this.order = [...ids]
    for (const id of ids) {
      this.tracks.set(id, makeTrack(id))
    }
  }

  getTrack(trackId: number): Track | null {
    return this.tracks.get(trackId) ?? null
  }

  getTrackIds(): number[] {
    return [...this.order]
  }
}

class FakePlaylistService {
  readonly tracksByPlaylist: Record<number, number[]>

  constructor(tracksByPlaylist: Record<number, number[]> = {}) {
    this.tracksByPlaylist = tracksByPlaylist
  }

  getTrackIds(playlistId: number): number[] {
    return [...(this.tracksByPlaylist[playlistId] ?? [])]
  }
}

class FakeQueueRepository {
  saved: number[][] = []
  private upNext: number[]

  constructor(upNext: number[] = []) {
    this.upNext = [...upNext]
  }

  load(): number[] {
    return [...this.upNext]
  }

  save(trackIds: number[]): void {
    this.upNext = [...trackIds]
    this.saved.push([...trackIds])
  }
}

class FakeEngine {
  calls: Array<{ method: string; args: unknown[] }> = []
  running = false
  startCount = 0
  output: EngineOutput = structuredClone(OUTPUT)
  devices: EngineDeviceList = {
    backend: 'null',
    selectedDeviceId: 'null-default',
    currentDeviceId: 'null-default',
    devices: [
      { id: 'null-default', name: 'Null Output', isDefault: true },
      { id: 'null-alt', name: 'Alternate Output', isDefault: false }
    ]
  }
  readonly failOpen = new Map<string, Error>()
  failPlay: Error | null = null
  private listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  private track: EngineTrack | null = null
  private transport: EngineState['state'] = 'idle'
  private positionMs = 0
  private durationMs = 0
  private volume = 0.72
  private muted = false

  on(event: string, listener: (...args: unknown[]) => void): () => void {
    const set = this.listeners.get(event) ?? new Set()
    set.add(listener)
    this.listeners.set(event, set)
    return () => {
      set.delete(listener)
    }
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      listener(...args)
    }
  }

  callCount(method: string): number {
    return this.calls.filter((call) => call.method === method).length
  }

  openedPaths(): string[] {
    return this.calls.filter((call) => call.method === 'open').map((call) => String(call.args[0]))
  }

  private record(method: string, ...args: unknown[]): void {
    this.calls.push({ method, args })
  }

  async start(): Promise<EngineReady> {
    this.record('start')
    this.startCount += 1
    this.running = true
    this.transport = 'stopped'
    const ready: EngineReady = {
      protocolVersion: 1,
      engineVersion: '0.1.0',
      backend: 'null',
      ffmpegVersion: '7.1.1',
      miniaudioVersion: '0.11.26',
      output: this.output
    }
    this.emit('ready', ready)
    return ready
  }

  async open(path: string): Promise<EngineTrack> {
    this.record('open', path)
    const failure = this.failOpen.get(path)
    if (failure) throw failure
    this.track = {
      path,
      durationMs: 60_000,
      sampleRate: 44100,
      channels: 2,
      codec: 'pcm_s16le',
      container: 'wav',
      probeFormat: 'wav',
      bitRate: 1411,
      sourceFormat: 's16',
      outputFormat: { sampleRate: 48000, channels: 2, format: 's16' }
    }
    this.durationMs = 60_000
    this.positionMs = 0
    return this.track
  }

  async play(): Promise<{ state: 'playing' }> {
    this.record('play')
    if (this.failPlay) throw this.failPlay
    this.transport = 'playing'
    return { state: 'playing' }
  }

  async pause(): Promise<{ state: 'paused' }> {
    this.record('pause')
    this.transport = 'paused'
    return { state: 'paused' }
  }

  async stop(): Promise<{ state: 'stopped'; positionMs: number }> {
    this.record('stop')
    this.transport = 'stopped'
    return { state: 'stopped', positionMs: this.positionMs }
  }

  async seek(positionMs: number): Promise<{ positionMs: number; durationMs: number }> {
    this.record('seek', positionMs)
    this.positionMs = positionMs
    return { positionMs, durationMs: this.durationMs }
  }

  async setVolume(volume: number): Promise<{ volume: number }> {
    this.record('setVolume', volume)
    this.volume = volume
    return { volume }
  }

  async setMute(muted: boolean): Promise<{ muted: boolean }> {
    this.record('setMute', muted)
    this.muted = muted
    return { muted }
  }

  async enumerateDevices(): Promise<EngineDeviceList> {
    this.record('enumerateDevices')
    return {
      ...this.devices,
      selectedDeviceId: this.output.selectedDeviceId,
      currentDeviceId: this.output.deviceId
    }
  }

  async selectDevice(id: string): Promise<EngineDeviceSelection> {
    this.record('selectDevice', id)
    const device = this.devices.devices.find((entry) => entry.id === id)
    if (!device) throw new Error('Unknown device')
    const previousDeviceId = this.output.deviceId
    this.output = {
      ...this.output,
      deviceId: id,
      deviceName: device.name,
      selectedDeviceId: id
    }
    return {
      deviceId: id,
      deviceName: device.name,
      fallback: false,
      previousDeviceId
    }
  }

  async getState(): Promise<EngineState> {
    this.record('getState')
    return {
      state: this.transport,
      track: this.track,
      positionMs: this.positionMs,
      durationMs: this.durationMs,
      volume: this.volume,
      muted: this.muted,
      output: this.output,
      protocolVersion: 1
    }
  }

  async shutdown(): Promise<void> {
    this.record('shutdown')
    this.running = false
  }

  exitUnexpectedly(): void {
    this.running = false
    this.emit('exit', { code: 1, signal: null })
  }
}

function createHarness(
  options: {
    ids?: number[]
    upNext?: number[]
    playlistTracks?: Record<number, number[]>
    queueLoadError?: boolean
  } = {}
): {
  service: PlaybackService
  engine: FakeEngine
  library: FakeLibrary
  playlist: FakePlaylistService
  config: FakeConfigStore
  queueRepository: FakeQueueRepository
  states: PlaybackState[]
} {
  const config = new FakeConfigStore()
  const library = new FakeLibrary(options.ids ?? [1, 2, 3, 4, 5, 6])
  const playlist = new FakePlaylistService(options.playlistTracks ?? {})
  const queueRepository = new FakeQueueRepository(options.upNext ?? [])
  if (options.queueLoadError) {
    vi.spyOn(queueRepository, 'load').mockImplementation(() => {
      throw new Error('queue load failed')
    })
  }
  const engine = new FakeEngine()
  const service = new PlaybackService(
    config as unknown as ConfigStore,
    library as unknown as LibraryService,
    playlist as unknown as PlaylistService,
    queueRepository as unknown as QueueRepository,
    '/fake/biu-audio-engine',
    undefined,
    engine as unknown as EngineClient
  )
  const states: PlaybackState[] = []
  service.onStateChanged((state) => states.push(state))
  return { service, engine, library, playlist, config, queueRepository, states }
}

describe('PlaybackService queue and playback', () => {
  it('builds the query queue and starts playback on the selected track', async () => {
    const { service, engine } = createHarness({ ids: [1, 2, 3] })
    const state = await service.playTrack(2)

    expect(state.status).toBe('playing')
    expect(state.track?.id).toBe(2)
    expect(state.queueLength).toBe(3)
    expect(state.queueIndex).toBe(1)
    expect(state.upNextLength).toBe(0)
    expect(engine.startCount).toBe(1)
    expect(engine.openedPaths()).toEqual(['/music/2.wav'])
    expect(engine.calls.some((call) => call.method === 'setVolume')).toBe(true)
    expect(engine.calls.some((call) => call.method === 'setMute')).toBe(true)
  })

  it('falls back to a single track when a query does not contain the requested id', async () => {
    const { service, engine } = createHarness({ ids: [1, 2, 3] })
    const state = await service.playTrackIds([0, 99], 1)

    expect(state.status).toBe('idle')
    expect(engine.startCount).toBe(0)
    expect(engine.openedPaths()).toEqual([])
  })

  it('plays playlist tracks in the playlist service order', async () => {
    const { service, engine } = createHarness({
      ids: [1, 2, 3],
      playlistTracks: { 4: [3, 2, 1] }
    })
    const state = await service.playPlaylistTrack(4, 2)

    expect(state.queueLength).toBe(3)
    expect(state.queueIndex).toBe(1)
    expect(engine.openedPaths()).toEqual(['/music/2.wav'])
  })

  it('manages, reorders and persists the up-next queue', async () => {
    const { service, engine, queueRepository } = createHarness({ ids: [1, 2, 3, 4, 5, 6] })
    await service.playTrack(1)
    await service.enqueue([4, 5], 'next')
    expect(service.getState().upNextLength).toBe(2)
    expect(queueRepository.saved.at(-1)).toEqual([4, 5])

    await service.enqueue([6, 99], 'end')
    expect(service.getQueue().upNext.map((track) => track.id)).toEqual([4, 5, 6])

    await service.moveQueueItem(0, 2)
    expect(service.getQueue().upNext.map((track) => track.id)).toEqual([5, 6, 4])

    await service.removeQueueItem(1)
    expect(service.getQueue().upNext.map((track) => track.id)).toEqual([5, 4])

    await service.playQueueItem(0)
    expect(service.getState().track?.id).toBe(5)
    expect(service.getQueue().upNext.map((track) => track.id)).toEqual([4])
    expect(engine.openedPaths().at(-1)).toBe('/music/5.wav')

    await service.clearQueue()
    expect(service.getState().upNextLength).toBe(0)
    expect(queueRepository.saved.at(-1)).toEqual([])
  })

  it('ignores invalid queue indices and unknown queue tracks', async () => {
    const { service, engine } = createHarness({ ids: [1, 2], upNext: [3] })
    const before = service.getState()

    await service.playQueueItem(-1)
    await service.removeQueueItem(1)
    await service.moveQueueItem(4, 0)
    expect(service.getState()).toEqual(before)
    expect(engine.startCount).toBe(0)
  })

  it('handles ended events with queue priority, repeat modes and wrapping', async () => {
    const first = createHarness({ ids: [1, 2, 3, 4] })
    await first.service.playTrack(1)
    await first.service.enqueue([4], 'next')
    first.engine.emit('ended', { reason: 'eof', durationMs: 60_000, positionMs: 60_000 })
    await vi.waitFor(() => expect(first.service.getState().track?.id).toBe(4))
    first.engine.emit('ended', { reason: 'eof', durationMs: 60_000, positionMs: 60_000 })
    await vi.waitFor(() => expect(first.service.getState().track?.id).toBe(2))

    const repeatOne = createHarness({ ids: [1, 2] })
    await repeatOne.service.playTrack(1)
    await repeatOne.service.setMode('repeat-one')
    const plays = repeatOne.engine.callCount('play')
    repeatOne.engine.emit('ended', { reason: 'eof', durationMs: 60_000, positionMs: 60_000 })
    await vi.waitFor(() => expect(repeatOne.engine.callCount('play')).toBe(plays + 1))
    expect(
      repeatOne.engine.calls.some((call) => call.method === 'seek' && call.args[0] === 0)
    ).toBe(true)

    const wrap = createHarness({ ids: [1, 2] })
    await wrap.service.playTrack(2)
    await wrap.service.setMode('repeat-all')
    wrap.engine.emit('ended', { reason: 'eof', durationMs: 60_000, positionMs: 60_000 })
    await vi.waitFor(() => expect(wrap.service.getState().track?.id).toBe(1))

    const stop = createHarness({ ids: [1] })
    await stop.service.playTrack(1)
    stop.engine.emit('ended', { reason: 'eof', durationMs: 60_000, positionMs: 60_000 })
    await vi.waitFor(() => expect(stop.service.getState().status).toBe('stopped'))
  })

  it('auto-skips tracks that fail to open', async () => {
    const { service, engine } = createHarness({ ids: [1, 2, 3] })
    engine.failOpen.set('/music/2.wav', new EngineRequestError('fileNotFound', 'missing'))
    await service.playTrack(2)
    await vi.waitFor(() => {
      expect(service.getState().track?.id).toBe(3)
      expect(service.getState().status).toBe('playing')
    })
    expect(engine.openedPaths()).toEqual(['/music/2.wav', '/music/3.wav'])
    expect(service.getState().error).toBeNull()
  })

  it('handles engine errors and recovers after an unexpected engine exit', async () => {
    const failure = createHarness({ ids: [1, 2] })
    await failure.service.playTrack(1)
    failure.engine.emit('engineError', {
      code: 'decodeError',
      message: 'bad frame',
      source: 'playback',
      recoverable: false,
      fatal: false
    })
    await vi.waitFor(() => expect(failure.service.getState().track?.id).toBe(2))

    const recovery = createHarness({ ids: [1, 2] })
    await recovery.service.playTrack(1)
    recovery.engine.emit('position', { positionMs: 2500, durationMs: 60_000 })
    recovery.engine.exitUnexpectedly()
    await vi.waitFor(() => {
      expect(recovery.engine.startCount).toBe(2)
      expect(recovery.service.getState().status).toBe('playing')
    })
    expect(recovery.engine.openedPaths()).toEqual(['/music/1.wav', '/music/1.wav'])
    expect(
      recovery.engine.calls.some((call) => call.method === 'seek' && call.args[0] === 2500)
    ).toBe(true)
  })

  it('updates position, state, output format and device listeners from engine events', async () => {
    const { service, engine } = createHarness({ ids: [1, 2] })
    await service.playTrack(1)
    engine.emit('position', { positionMs: 1200, durationMs: 60_000 })
    expect(service.getState().positionMs).toBe(1200)

    engine.emit('stateChanged', { state: 'paused', positionMs: 1300, durationMs: 60_000 })
    expect(service.getState().status).toBe('paused')

    engine.emit('outputFormatChanged', {
      sampleRate: 96000,
      channels: 2,
      format: 's32',
      backend: 'miniaudio',
      deviceId: 'device-x',
      deviceName: 'Device X'
    })
    expect(service.getState().output?.sampleRate).toBe(96000)
    expect(service.getState().output?.deviceName).toBe('Device X')

    const received: string[] = []
    const unsubscribe = service.onDeviceChanged((event) => received.push(event.reason))
    engine.output = {
      ...engine.output,
      deviceId: 'null-alt',
      deviceName: 'Alternate Output',
      selectedDeviceId: 'null-alt'
    }
    engine.emit('deviceChanged', {
      deviceId: 'null-alt',
      deviceName: 'Alternate Output',
      previousDeviceId: 'null-default',
      reason: 'fallback'
    })
    await vi.waitFor(() => expect(received).toEqual(['fallback']))
    expect(service.getState().output?.deviceId).toBe('null-alt')
    unsubscribe()
    engine.emit('protocolError', new Error('bad line'))
  })

  it('selects devices, changes playback settings and exposes no-op behavior safely', async () => {
    const { service, engine, config } = createHarness({ ids: [1, 2] })

    expect((await service.getDevices()).devices).toHaveLength(2)
    await service.selectDevice('null-alt')
    expect(config.updates.at(-1)?.playback?.outputDeviceId).toBe('null-alt')

    await service.selectDevice(null)
    expect(config.updates.at(-1)?.playback?.outputDeviceId).toBeNull()

    await service.setVolume(0.25)
    await service.setMuted(true)
    await service.setMode('shuffle')
    expect(config.updates.some((patch) => patch.playback?.volume === 0.25)).toBe(true)
    expect(config.updates.some((patch) => patch.playback?.muted === true)).toBe(true)
    expect(config.updates.some((patch) => patch.playback?.mode === 'shuffle')).toBe(true)
    expect(engine.calls.some((call) => call.method === 'setVolume' && call.args[0] === 0.25)).toBe(
      true
    )
    expect(engine.calls.some((call) => call.method === 'setMute' && call.args[0] === true)).toBe(
      true
    )
  })

  it('pauses, resumes, seeks, goes to previous/next and stops', async () => {
    const { service, engine } = createHarness({ ids: [1, 2, 3] })
    await service.playTrack(2)
    await service.pause()
    expect(service.getState().status).toBe('paused')
    await service.pause()
    expect(engine.callCount('pause')).toBe(1)

    await service.play()
    expect(service.getState().status).toBe('playing')
    await service.seek(4000)
    expect(service.getState().positionMs).toBe(4000)
    await service.previous()
    expect(service.getState().positionMs).toBe(0)
    await service.previous()
    await vi.waitFor(() => expect(service.getState().track?.id).toBe(1))

    await service.stop()
    expect(service.getState().status).toBe('stopped')
    await service.play()
    await vi.waitFor(() => expect(service.getState().status).toBe('playing'))
    await service.next()
    await vi.waitFor(() => expect(service.getState().track?.id).toBe(2))
  })

  it('returns safely from control calls without a track or queue', async () => {
    const { service, engine } = createHarness({ ids: [1] })
    expect((await service.play()).status).toBe('idle')
    expect((await service.pause()).status).toBe('idle')
    expect((await service.stop()).status).toBe('idle')
    expect((await service.next()).status).toBe('idle')
    expect((await service.previous()).status).toBe('idle')
    expect((await service.seek(1000)).status).toBe('idle')
    expect(engine.startCount).toBe(0)
  })

  it('survives queue restore, query and playlist failures', async () => {
    const restored = createHarness({ queueLoadError: true })
    expect(restored.service.getState().upNextLength).toBe(0)

    const libraryFailure = createHarness({ ids: [1, 2, 3] })
    vi.spyOn(libraryFailure.library, 'getTrackIds').mockImplementation(() => {
      throw new Error('query failed')
    })
    const fallback = await libraryFailure.service.playTrack(2)
    expect(fallback.track?.id).toBe(2)
    expect(fallback.queueLength).toBe(1)

    const playlistFailure = createHarness({ ids: [1, 2, 3] })
    vi.spyOn(playlistFailure.playlist, 'getTrackIds').mockImplementation(() => {
      throw new Error('playlist failed')
    })
    const playlistState = await playlistFailure.service.playPlaylistTrack(4, 2)
    expect(playlistState.track?.id).toBe(2)
    expect(playlistState.queueLength).toBe(1)

    const emptyQueue = createHarness({ ids: [1] })
    expect((await emptyQueue.service.playTrackIds([])).status).toBe('idle')
    expect(emptyQueue.engine.startCount).toBe(0)
  })

  it('shuffles, falls back for unknown start ids and filters missing queued tracks', async () => {
    const filtered = createHarness({ ids: [1, 2], upNext: [2] })
    filtered.library.tracks.delete(2)
    expect(filtered.service.getQueue().upNext).toEqual([])

    const shuffled = createHarness({ ids: [1, 2, 3] })
    await shuffled.service.setMode('shuffle')
    const first = await shuffled.service.playTrack(2)
    expect(first.track?.id).toBe(2)
    expect(first.queueIndex).toBe(0)

    const fallback = await shuffled.service.playTrackIds([1, 2, 3], 99)
    expect(fallback.track?.id).toBe(1)
  })

  it('restarts a queue-origin track and plays queued tracks from other entry points', async () => {
    const queued = createHarness({ ids: [1, 2], upNext: [2] })
    await queued.service.playTrack(1)
    await queued.service.playQueueItem(0)
    expect(queued.service.getState().track?.id).toBe(2)
    await queued.service.stop()
    const resumed = await queued.service.play()
    expect(resumed.track?.id).toBe(2)
    expect(resumed.status).toBe('playing')

    const queuedOnly = createHarness({ ids: [1, 2], upNext: [2] })
    const queuedState = await queuedOnly.service.play()
    expect(queuedState.track?.id).toBe(2)

    const next = createHarness({ ids: [1, 2, 3], upNext: [3] })
    await next.service.playTrack(1)
    await next.service.next()
    expect(next.service.getState().track?.id).toBe(3)

    const previous = createHarness({ ids: [1, 2] })
    await previous.service.playTrack(1)
    await previous.service.setMode('repeat-all')
    await previous.service.previous()
    expect(previous.service.getState().track?.id).toBe(2)
  })

  it('keeps working when settings, devices or queue persistence are unavailable', async () => {
    const harness = createHarness({ ids: [1, 2] })
    harness.config.update({ playback: { outputDeviceId: 'missing-device' } })
    await harness.service.playTrack(1)
    expect(harness.service.getState().status).toBe('playing')

    vi.spyOn(harness.engine, 'setVolume').mockRejectedValueOnce(new Error('volume failed'))
    expect((await harness.service.setVolume(0.4)).volume).toBe(0.4)
    vi.spyOn(harness.engine, 'setMute').mockRejectedValueOnce(new Error('mute failed'))
    expect((await harness.service.setMuted(false)).muted).toBe(false)

    vi.spyOn(harness.queueRepository, 'save').mockImplementation(() => {
      throw new Error('queue save failed')
    })
    expect((await harness.service.enqueue([2], 'end')).upNextLength).toBe(1)

    vi.spyOn(harness.config, 'update').mockImplementation(() => {
      throw new Error('config write failed')
    })
    expect((await harness.service.setMode('sequence')).mode).toBe('sequence')
  })

  it('handles output errors, error-state events and non-playing engine exits', async () => {
    const output = createHarness({ ids: [1] })
    await output.service.playTrack(1)
    output.engine.emit('engineError', {
      code: 'outputLost',
      message: 'lost',
      source: 'output',
      recoverable: true,
      fatal: false
    })
    expect(output.service.getState().status).toBe('playing')

    const noTrack = createHarness({ ids: [1] })
    noTrack.engine.emit('engineError', {
      code: 'x',
      message: 'x',
      source: 'playback',
      recoverable: true,
      fatal: false
    })
    expect(noTrack.service.getState().status).toBe('idle')

    const failed = createHarness({ ids: [1] })
    failed.engine.failOpen.set('/music/1.wav', new EngineRequestError('unsupportedAudio', 'bad'))
    await failed.service.playTrack(1)
    expect(failed.service.getState().status).toBe('error')
    failed.engine.emit('engineError', {
      code: 'decodeError',
      message: 'again',
      source: 'playback',
      recoverable: false,
      fatal: false
    })
    expect(failed.service.getState().status).toBe('error')
    failed.engine.emit('stateChanged', { state: 'stopped', positionMs: 12, durationMs: 60_000 })
    expect(failed.service.getState().positionMs).toBe(12)

    const idle = createHarness({ ids: [1] })
    idle.engine.exitUnexpectedly()
    expect(idle.service.getState().status).toBe('idle')

    const outputState = createHarness({ ids: [1] })
    await outputState.service.playTrack(1)
    vi.spyOn(outputState.engine, 'getState').mockRejectedValue(new Error('state failed'))
    await outputState.service.selectDevice('null-alt')
    outputState.engine.emit('deviceChanged', {
      deviceId: 'null-alt',
      deviceName: 'Alternate',
      previousDeviceId: 'null-default',
      reason: 'default-change'
    })
    await Promise.resolve()

    const defaultDevice = createHarness({ ids: [1] })
    defaultDevice.config.update({ playback: { outputDeviceId: 'null-alt' } })
    defaultDevice.engine.devices = {
      backend: 'null',
      selectedDeviceId: 'null-default',
      currentDeviceId: 'null-default',
      devices: []
    }
    await defaultDevice.service.selectDevice(null)
    expect(defaultDevice.config.get().playback.outputDeviceId).toBeNull()
  })

  it('shuts down an engine safely and only once', async () => {
    const { service, engine } = createHarness({ ids: [1] })
    await service.playTrack(1)
    await service.shutdown()
    expect(engine.running).toBe(false)
    await service.shutdown()
  })
})
