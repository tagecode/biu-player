import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  APP_PRODUCT_NAME,
  resolveAppDataDirectory,
  type AppPathEnvironment
} from '../../src/main/services/app-paths'

function environment(overrides: Partial<AppPathEnvironment> = {}): AppPathEnvironment {
  return {
    isPackaged: true,
    executableDir: '/opt/biu',
    appDataDir: '/app-data',
    pathExists: () => false,
    ...overrides
  }
}

describe('resolveAppDataDirectory', () => {
  it('gives the explicit override the highest priority', () => {
    const result = resolveAppDataDirectory(
      environment({
        userDataOverride: '  /custom/data  ',
        portableExecutableDir: '/portable-root',
        pathExists: () => true
      })
    )

    expect(result).toEqual({ dataDir: resolve('/custom/data'), portable: false })
  })

  it('uses the portable executable directory when the packager sets it', () => {
    const result = resolveAppDataDirectory(
      environment({
        portableExecutableDir: '/portable-root',
        pathExists: () => true
      })
    )

    expect(result).toEqual({ dataDir: join('/portable-root', 'data'), portable: true })
  })

  it('uses a portable flag beside the executable when present', () => {
    const flag = join('/opt/biu', 'portable.flag')
    const result = resolveAppDataDirectory(
      environment({
        pathExists: (path) => path === flag
      })
    )

    expect(result).toEqual({ dataDir: join('/opt/biu', 'data'), portable: true })
  })

  it('falls back to the platform app-data directory for installed builds', () => {
    const result = resolveAppDataDirectory(environment())

    expect(result).toEqual({
      dataDir: join('/app-data', APP_PRODUCT_NAME),
      portable: false
    })
  })

  it('does not activate portable mode for an unpackaged development run', () => {
    const result = resolveAppDataDirectory(
      environment({
        isPackaged: false,
        portableExecutableDir: '/portable-root',
        pathExists: () => true
      })
    )

    expect(result).toEqual({
      dataDir: join('/app-data', APP_PRODUCT_NAME),
      portable: false
    })
  })
})
