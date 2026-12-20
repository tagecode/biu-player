import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const electronMock = vi.hoisted(() => ({
  app: {
    isPackaged: false,
    getPath: vi.fn((name: string) => `/mock/${name}`),
    setPath: vi.fn()
  }
}))

vi.mock('electron', () => electronMock)

const modulePath = '../../src/main/services/app-paths'
const temporaryDirectories: string[] = []

afterEach(() => {
  delete process.env.BIU_USER_DATA_DIR
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('app paths initialization', () => {
  it('throws before the paths are initialized', async () => {
    const module = await import(modulePath)
    expect(() => module.getAppPaths()).toThrow('App paths have not been initialized')
  })

  it('creates data directories and registers them with Electron', async () => {
    vi.resetModules()
    const directory = mkdtempSync(join(tmpdir(), 'biu-paths-'))
    temporaryDirectories.push(directory)
    process.env.BIU_USER_DATA_DIR = directory

    const module = await import(modulePath)
    const paths = module.initializeAppPaths()

    expect(paths.dataDir).toBe(resolve(directory))
    expect(paths.portable).toBe(false)
    expect(paths.configFile).toBe(join(resolve(directory), 'config.json'))
    expect(paths.databaseFile).toBe(join(resolve(directory), 'library.db'))
    expect(existsSync(paths.logsDir)).toBe(true)
    expect(existsSync(paths.crashDumpsDir)).toBe(true)
    expect(module.getAppPaths()).toBe(paths)
    expect(electronMock.app.setPath).toHaveBeenCalledWith('userData', paths.dataDir)
    expect(electronMock.app.setPath).toHaveBeenCalledWith('logs', paths.logsDir)
    expect(electronMock.app.setPath).toHaveBeenCalledWith('crashDumps', paths.crashDumpsDir)
  })
})
