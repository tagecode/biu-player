import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { createInterface, type Interface } from 'node:readline'
import type {
  EngineDeviceList,
  EngineDeviceSelection,
  EngineEnded,
  EngineErrorInfo,
  EngineMuteResult,
  EngineOutputFormatChanged,
  EnginePlayResult,
  EnginePosition,
  EngineReady,
  EngineSeekResult,
  EngineState,
  EngineStateChanged,
  EngineStopResult,
  EngineTrack,
  EngineVolumeResult,
  EngineDeviceChanged
} from '@shared/engine'

export type EngineLogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface EngineClientOptions {
  binaryPath: string
  env?: NodeJS.ProcessEnv
  cwd?: string
  readyTimeoutMs?: number
  requestTimeoutMs?: number
  log?: (level: EngineLogLevel, message: string) => void
}

export interface EngineExitInfo {
  code: number | null
  signal: NodeJS.Signals | null
}

export interface EngineClientEvents {
  ready: [EngineReady]
  outputFormatChanged: [EngineOutputFormatChanged]
  stateChanged: [EngineStateChanged]
  position: [EnginePosition]
  ended: [EngineEnded]
  engineError: [EngineErrorInfo]
  deviceChanged: [EngineDeviceChanged]
  exit: [EngineExitInfo]
  protocolError: [Error]
}

class TypedEmitter<Events extends { [K in keyof Events]: unknown[] }> {
  private readonly emitter = new EventEmitter()

  on<K extends keyof Events>(event: K, listener: (...args: Events[K]) => void): () => void {
    const handler = (...args: unknown[]): void => {
      ;(listener as (...args: unknown[]) => void)(...args)
    }
    this.emitter.on(event as string, handler)
    return () => {
      this.emitter.removeListener(event as string, handler)
    }
  }

  protected emit<K extends keyof Events>(event: K, ...args: Events[K]): void {
    this.emitter.emit(event as string, ...args)
  }

  protected removeAllListeners(): void {
    this.emitter.removeAllListeners()
  }
}

interface PendingRequest {
  method: string
  timer: NodeJS.Timeout
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
}

export class EngineRequestError extends Error {
  readonly code: string
  readonly details: Record<string, unknown> | undefined

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'EngineRequestError'
    this.code = code
    this.details = details
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

export class EngineClient extends TypedEmitter<EngineClientEvents> {
  private readonly binaryPath: string
  private readonly env: NodeJS.ProcessEnv
  private readonly cwd: string | undefined
  private readonly readyTimeoutMs: number
  private readonly requestTimeoutMs: number
  private readonly log: (level: EngineLogLevel, message: string) => void

  private child: ChildProcessWithoutNullStreams | null = null
  private stdoutReader: Interface | null = null
  private stderrReader: Interface | null = null
  private readyPromise: Promise<EngineReady> | null = null
  private readyResolve: ((info: EngineReady) => void) | null = null
  private readyReject: ((reason: Error) => void) | null = null
  private readyTimer: NodeJS.Timeout | null = null
  private nextId = 1
  private pending = new Map<number, PendingRequest>()
  private closed = false

  constructor(options: EngineClientOptions) {
    super()
    this.binaryPath = options.binaryPath
    this.env = options.env ?? {}
    this.cwd = options.cwd
    this.readyTimeoutMs = options.readyTimeoutMs ?? 15000
    this.requestTimeoutMs = options.requestTimeoutMs ?? 10000
    this.log = options.log ?? (() => undefined)
  }

  get running(): boolean {
    return this.child !== null && this.child.exitCode === null
  }

  async start(): Promise<EngineReady> {
    if (this.closed) {
      throw new Error('Audio engine client has been shut down')
    }
    if (this.readyPromise) {
      return this.readyPromise
    }

    const promise = new Promise<EngineReady>((resolve, reject) => {
      this.readyResolve = resolve
      this.readyReject = reject
    })
    this.readyPromise = promise
    this.readyTimer = setTimeout(() => {
      this.failStart(
        new Error(`Audio engine did not become ready within ${this.readyTimeoutMs} ms`)
      )
    }, this.readyTimeoutMs)

    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(this.binaryPath, [], {
        cwd: this.cwd,
        env: { ...process.env, ...this.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      })
    } catch (error) {
      this.failStart(toError(error))
      return promise
    }

    this.child = child
    this.attachChild(child)
    return promise
  }

  async open(path: string): Promise<EngineTrack> {
    return this.request<EngineTrack>('open', { path })
  }

  async play(): Promise<EnginePlayResult> {
    return this.request<EnginePlayResult>('play')
  }

  async pause(): Promise<{ state: EngineState['state'] }> {
    return this.request<{ state: EngineState['state'] }>('pause')
  }

  async stop(): Promise<EngineStopResult> {
    return this.request<EngineStopResult>('stop')
  }

  async seek(ms: number): Promise<EngineSeekResult> {
    return this.request<EngineSeekResult>('seek', { ms })
  }

  async setVolume(volume: number): Promise<EngineVolumeResult> {
    return this.request<EngineVolumeResult>('setVolume', { volume })
  }

  async setMute(muted: boolean): Promise<EngineMuteResult> {
    return this.request<EngineMuteResult>('setMute', { muted })
  }

  async enumerateDevices(): Promise<EngineDeviceList> {
    return this.request<EngineDeviceList>('enumerateDevices')
  }

  async selectDevice(id: string): Promise<EngineDeviceSelection> {
    return this.request<EngineDeviceSelection>('selectDevice', { id })
  }

  async getState(): Promise<EngineState> {
    return this.request<EngineState>('getState')
  }

  async shutdown(): Promise<void> {
    if (this.closed && this.child === null) {
      return
    }
    this.closed = true
    const child = this.child
    if (!child || child.exitCode !== null) {
      this.rejectReady(new Error('Audio engine process exited'))
      this.clearProcessState()
      return
    }

    try {
      await this.sendRequest('shutdown', undefined, 2000)
    } catch (error) {
      this.log('debug', `Engine shutdown request failed: ${toError(error).message}`)
    }

    await this.waitForExit(2000)
    if (this.child) {
      this.child.kill('SIGTERM')
      await this.waitForExit(1000)
    }
    this.rejectPending(new Error('Audio engine client has been shut down'))
  }

  private async ensureStarted(): Promise<EngineReady> {
    if (this.closed) {
      throw new Error('Audio engine client has been shut down')
    }
    return this.readyPromise ?? this.start()
  }

  private async request<T>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = this.requestTimeoutMs
  ): Promise<T> {
    await this.ensureStarted()
    return this.sendRequest<T>(method, params, timeoutMs)
  }

  private sendRequest<T>(
    method: string,
    params: Record<string, unknown> | undefined,
    timeoutMs: number
  ): Promise<T> {
    const child = this.child
    if (!child || child.exitCode !== null) {
      return Promise.reject(new Error('Audio engine process is not running'))
    }

    const id = this.nextId++
    const request: Record<string, unknown> = { id, method }
    if (params !== undefined) {
      request.params = params
    }

    const line = `${JSON.stringify(request)}\n`
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Audio engine request timed out: ${method}`))
      }, timeoutMs)

      this.pending.set(id, {
        method,
        timer,
        resolve: (value) => resolve(value as T),
        reject
      })

      try {
        child.stdin.write(line, (error) => {
          if (!error) {
            return
          }
          const pending = this.pending.get(id)
          if (!pending) {
            return
          }
          this.pending.delete(id)
          clearTimeout(pending.timer)
          pending.reject(error)
        })
      } catch (error) {
        const pending = this.pending.get(id)
        if (pending) {
          this.pending.delete(id)
          clearTimeout(pending.timer)
          pending.reject(toError(error))
        }
      }
    })
  }

  private attachChild(child: ChildProcessWithoutNullStreams): void {
    const stdout = createInterface({ input: child.stdout, crlfDelay: Infinity })
    const stderr = createInterface({ input: child.stderr, crlfDelay: Infinity })
    this.stdoutReader = stdout
    this.stderrReader = stderr

    stdout.on('line', (line) => this.handleLine(line))
    stdout.on('error', (error) => this.emit('protocolError', error))
    stderr.on('line', (line) => {
      if (line.trim()) {
        this.log('debug', line)
      }
    })
    stderr.on('error', (error) => this.emit('protocolError', error))
    child.on('error', (error) => this.handleProcessError(error))
    child.on('exit', (code, signal) => this.handleExit(code, signal))
    child.stdin.on('error', (error) => {
      this.rejectPending(toError(error))
    })
  }

  private handleLine(line: string): void {
    const text = line.endsWith('\r') ? line.slice(0, -1) : line
    if (!text.trim()) {
      return
    }

    let message: unknown
    try {
      message = JSON.parse(text)
    } catch {
      this.emit('protocolError', new Error('Audio engine wrote invalid JSON'))
      return
    }

    if (!isRecord(message)) {
      this.emit('protocolError', new Error('Audio engine wrote a non-object message'))
      return
    }

    if (typeof message.event === 'string') {
      this.handleEvent(message.event, message.data)
      return
    }

    if (typeof message.id !== 'number') {
      this.emit('protocolError', new Error('Audio engine sent a message without an id'))
      return
    }

    this.handleResponse(message)
  }

  private handleResponse(message: Record<string, unknown>): void {
    const id = message.id as number
    const pending = this.pending.get(id)
    if (!pending) {
      return
    }
    this.pending.delete(id)
    clearTimeout(pending.timer)

    if (isRecord(message.error)) {
      const error = message.error
      const code = typeof error.code === 'string' ? error.code : 'engineError'
      const text = typeof error.message === 'string' ? error.message : 'Audio engine request failed'
      pending.reject(
        new EngineRequestError(code, text, isRecord(error.details) ? error.details : undefined)
      )
      return
    }

    pending.resolve(message.result)
  }

  private handleEvent(event: string, data: unknown): void {
    if (!isRecord(data)) {
      this.emit('protocolError', new Error(`Audio engine event "${event}" has invalid data`))
      return
    }

    switch (event) {
      case 'ready': {
        if (data.protocolVersion !== 1) {
          this.failStart(
            new Error(`Unsupported audio engine protocol version: ${String(data.protocolVersion)}`)
          )
          return
        }
        const info = data as unknown as EngineReady
        this.resolveReady(info)
        this.emit('ready', info)
        return
      }
      case 'outputFormatChanged':
        this.emit('outputFormatChanged', data as unknown as EngineOutputFormatChanged)
        return
      case 'stateChanged':
        this.emit('stateChanged', data as unknown as EngineStateChanged)
        return
      case 'position':
        this.emit('position', data as unknown as EnginePosition)
        return
      case 'ended':
        this.emit('ended', data as unknown as EngineEnded)
        return
      case 'error':
        this.emit('engineError', data as unknown as EngineErrorInfo)
        return
      case 'deviceChanged':
        this.emit('deviceChanged', data as unknown as EngineDeviceChanged)
        return
      default:
        this.emit('protocolError', new Error(`Unknown audio engine event: ${event}`))
    }
  }

  private resolveReady(info: EngineReady): void {
    this.clearReadyTimer()
    const resolve = this.readyResolve
    this.readyResolve = null
    this.readyReject = null
    resolve?.(info)
  }

  private rejectReady(error: Error): void {
    this.clearReadyTimer()
    const reject = this.readyReject
    this.readyResolve = null
    this.readyReject = null
    this.readyPromise = null
    reject?.(error)
  }

  private failStart(error: Error): void {
    this.rejectReady(error)
    if (this.child) {
      this.child.kill()
    }
    this.clearProcessState()
  }

  private handleProcessError(error: Error): void {
    if (this.readyReject) {
      this.failStart(error)
      return
    }
    this.emit('protocolError', error)
  }

  private handleExit(code: number | null, signal: NodeJS.Signals | null): void {
    this.rejectPending(new Error('Audio engine process exited'))
    this.rejectReady(new Error('Audio engine process exited'))
    this.clearProcessState()
    this.emit('exit', { code, signal })
  }

  private clearProcessState(): void {
    this.stdoutReader?.close()
    this.stderrReader?.close()
    this.stdoutReader = null
    this.stderrReader = null
    this.child = null
    this.readyPromise = null
    this.readyResolve = null
    this.readyReject = null
  }

  private clearReadyTimer(): void {
    if (this.readyTimer) {
      clearTimeout(this.readyTimer)
      this.readyTimer = null
    }
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
  }

  private waitForExit(timeoutMs: number): Promise<void> {
    if (!this.child) {
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      let settled = false
      const finish = (): void => {
        if (settled) {
          return
        }
        settled = true
        clearTimeout(timer)
        off()
        resolve()
      }
      const timer = setTimeout(finish, timeoutMs)
      const off = this.on('exit', () => finish())
      if (!this.child) {
        finish()
      }
    })
  }

  protected disposeListeners(): void {
    this.removeAllListeners()
  }
}
