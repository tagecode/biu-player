export type EngineBackend = 'miniaudio' | 'null'

export type EngineTransportState = 'idle' | 'stopped' | 'playing' | 'paused'

export type EngineErrorSource = 'open' | 'playback' | 'output'

export type EngineDeviceChangeReason = 'initial' | 'fallback' | 'selected' | 'device-lost'

export interface EngineOutputFormat {
  sampleRate: number
  channels: number
  format: string
}

export interface EngineOutput {
  backend: EngineBackend
  available: boolean
  deviceId: string | null
  deviceName: string | null
  selectedDeviceId: string | null
  sampleRate: number
  channels: number
  format: string
}

export interface EngineTrack {
  path: string
  durationMs: number
  sampleRate: number
  channels: number
  codec: string
  container: string
  probeFormat: string
  bitRate: number
  sourceFormat: string
  outputFormat: EngineOutputFormat
}

export interface EngineState {
  state: EngineTransportState
  track: EngineTrack | null
  positionMs: number
  durationMs: number
  volume: number
  muted: boolean
  output: EngineOutput
  protocolVersion: number
}

export interface EngineReady {
  protocolVersion: number
  engineVersion: string
  backend: EngineBackend
  ffmpegVersion: string
  miniaudioVersion: string
  output: EngineOutput
}

export interface EngineDevice {
  id: string
  name: string
  isDefault: boolean
}

export interface EngineDeviceList {
  backend: EngineBackend
  selectedDeviceId: string | null
  currentDeviceId: string | null
  devices: EngineDevice[]
}

export interface EngineDeviceSelection {
  deviceId: string | null
  deviceName: string | null
  fallback: boolean
  previousDeviceId: string | null
}

export interface EngineOutputFormatChanged {
  sampleRate: number
  channels: number
  format: string
  backend: EngineBackend
  deviceId: string | null
  deviceName: string | null
}

export interface EngineStateChanged {
  state: EngineTransportState
  positionMs: number
  durationMs: number
}

export interface EnginePosition {
  positionMs: number
  durationMs: number
}

export interface EngineEnded {
  reason: 'eof'
  durationMs: number
  positionMs: number
}

export interface EngineErrorInfo {
  code: string
  message: string
  source: EngineErrorSource
  recoverable: boolean
  fatal: boolean
  details?: Record<string, unknown>
}

export interface EngineDeviceChanged {
  deviceId: string | null
  deviceName: string | null
  previousDeviceId: string | null
  reason: EngineDeviceChangeReason
}

export interface EnginePlayResult {
  state: EngineTransportState
}

export interface EngineStopResult {
  state: EngineTransportState
  positionMs?: number
}

export interface EngineSeekResult {
  positionMs: number
  durationMs: number
}

export interface EngineVolumeResult {
  volume: number
}

export interface EngineMuteResult {
  muted: boolean
}
