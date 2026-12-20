import type { EngineOutput } from './engine'
import type { PlaybackMode, Track } from './types'

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'stopped' | 'error'

export interface PlaybackErrorInfo {
  code: string
  message: string
  recoverable: boolean
}

export interface PlaybackState {
  status: PlaybackStatus
  track: Track | null
  positionMs: number
  durationMs: number
  volume: number
  muted: boolean
  mode: PlaybackMode
  queueLength: number
  queueIndex: number
  upNextLength: number
  error: PlaybackErrorInfo | null
  output: EngineOutput | null
}

export type QueuePlacement = 'next' | 'end'

export interface PlaybackQueue {
  current: Track | null
  upNext: Track[]
}
