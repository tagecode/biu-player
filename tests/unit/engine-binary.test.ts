import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  engineBinaryName,
  resolveEngineBinaryPath,
  type EngineBinaryResolution
} from '../../src/main/services/engine-binary'

const base: EngineBinaryResolution = {
  isPackaged: false,
  resourcesPath: '/resources',
  appPath: '/app',
  platform: 'darwin',
  env: {}
}

describe('engine binary resolution', () => {
  it('uses the platform executable name', () => {
    expect(engineBinaryName('darwin')).toBe('biu-audio-engine')
    expect(engineBinaryName('linux')).toBe('biu-audio-engine')
    expect(engineBinaryName('win32')).toBe('biu-audio-engine.exe')
  })

  it('prefers BIU_ENGINE_PATH over every other location', () => {
    const result = resolveEngineBinaryPath({
      ...base,
      isPackaged: true,
      env: { BIU_ENGINE_PATH: '  /custom/biu-engine  ' }
    })

    expect(result).toBe('/custom/biu-engine')
  })

  it('resolves packaged binaries under resources/engine', () => {
    expect(resolveEngineBinaryPath({ ...base, isPackaged: true })).toBe(
      join('/resources', 'engine', 'biu-audio-engine')
    )
    expect(resolveEngineBinaryPath({ ...base, isPackaged: true, platform: 'win32' })).toBe(
      join('/resources', 'engine', 'biu-audio-engine.exe')
    )
  })

  it('resolves development binaries under appPath/engine/build', () => {
    expect(resolveEngineBinaryPath(base)).toBe(join('/app', 'engine', 'build', 'biu-audio-engine'))
  })
})
