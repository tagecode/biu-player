import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { EngineEnded, EnginePosition, EngineStateChanged } from '../../src/shared/engine'
import {
  EngineClient,
  EngineRequestError,
  type EngineClientEvents
} from '../../src/main/services/engine-client'
import { engineBinaryName } from '../../src/main/services/engine-binary'

const enginePath = join(process.cwd(), 'engine', 'build', engineBinaryName())
const describeWithEngine = existsSync(enginePath) ? describe : describe.skip

const temporaryDirectories: string[] = []
let client: EngineClient | null = null

function makeTemporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'biu-engine-'))
  temporaryDirectories.push(directory)
  return directory
}

function writeSineWav(path: string, seconds = 2, sampleRate = 44100, channels = 2): void {
  const frameCount = sampleRate * seconds
  const dataSize = frameCount * channels * 2
  const buffer = Buffer.alloc(44 + dataSize)

  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * channels * 2, 28)
  buffer.writeUInt16LE(channels * 2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)

  for (let frame = 0; frame < frameCount; frame++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * frame) / sampleRate) * 0.2 * 32767)
    for (let channel = 0; channel < channels; channel++) {
      buffer.writeInt16LE(sample, 44 + (frame * channels + channel) * 2)
    }
  }

  writeFileSync(path, buffer)
}

function waitForEvent<K extends keyof EngineClientEvents>(
  target: EngineClient,
  event: K,
  predicate: (...args: EngineClientEvents[K]) => boolean,
  timeoutMs = 5000
): Promise<EngineClientEvents[K][0]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off()
      reject(new Error(`Timed out waiting for engine event: ${event}`))
    }, timeoutMs)
    const off = target.on(event, (...args) => {
      if (predicate(...args)) {
        clearTimeout(timer)
        off()
        resolve(args[0])
      }
    })
  })
}

afterEach(async () => {
  if (client) {
    await client.shutdown()
    client = null
  }
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describeWithEngine('EngineClient', () => {
  it('drives the real engine protocol through the null output backend', async () => {
    client = new EngineClient({
      binaryPath: enginePath,
      env: { BIU_AUDIO_NULL: '1', BIU_AUDIO_LOG: 'silent' }
    })

    const ready = await client.start()
    expect(ready.protocolVersion).toBe(1)
    expect(ready.backend).toBe('null')
    expect(ready.output.available).toBe(true)
    expect(ready.output.sampleRate).toBe(48000)
    expect(ready.output.channels).toBe(2)
    expect(ready.output.format).toBe('s16')

    const directory = makeTemporaryDirectory()
    const wavPath = join(directory, 'sine.wav')
    writeSineWav(wavPath)

    const track = await client.open(wavPath)
    expect(track.path).toBe(wavPath)
    expect(track.sampleRate).toBe(44100)
    expect(track.channels).toBe(2)
    expect(track.durationMs).toBe(2000)

    const started = waitForEvent(
      client,
      'stateChanged',
      (state: EngineStateChanged) => state.state === 'playing'
    )
    const position = waitForEvent(
      client,
      'position',
      (value: EnginePosition) => value.positionMs >= 150
    )
    await client.play()
    await started
    await position

    const seekResult = await client.seek(1500)
    expect(seekResult.positionMs).toBe(1500)
    expect(seekResult.durationMs).toBe(2000)

    const paused = waitForEvent(
      client,
      'stateChanged',
      (state: EngineStateChanged) => state.state === 'paused'
    )
    await client.pause()
    await paused
    expect((await client.getState()).state).toBe('paused')

    await client.setVolume(0.25)
    await client.setMute(true)
    const pausedState = await client.getState()
    expect(pausedState.volume).toBe(0.25)
    expect(pausedState.muted).toBe(true)

    const devices = await client.enumerateDevices()
    expect(devices.backend).toBe('null')
    expect(devices.devices.map((device) => device.id)).toEqual(['null-default', 'null-alt'])
    const selected = await client.selectDevice('null-alt')
    expect(selected.fallback).toBe(false)
    expect(selected.deviceId).toBe('null-alt')

    const ended = waitForEvent(client, 'ended', (value: EngineEnded) => value.reason === 'eof')
    await client.play()
    await ended
    expect((await client.getState()).state).toBe('stopped')

    await expect(client.open(join(directory, 'missing.wav'))).rejects.toBeInstanceOf(
      EngineRequestError
    )
    await expect(client.open(join(directory, 'missing.wav'))).rejects.toMatchObject({
      code: 'fileNotFound'
    })
    expect((await client.getState()).track?.path).toBe(wavPath)

    await client.stop()
    expect((await client.getState()).state).toBe('stopped')
  }, 30000)
})
