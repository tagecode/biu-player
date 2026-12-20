import { app } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const APP_PRODUCT_NAME = 'BiuPlayer'
export const APP_DISPLAY_NAME = '博音音乐播放器'

export interface AppPaths {
  dataDir: string
  configFile: string
  databaseFile: string
  logsDir: string
  crashDumpsDir: string
  portable: boolean
}

let cachedPaths: AppPaths | null = null

export interface AppPathEnvironment {
  userDataOverride?: string
  isPackaged: boolean
  portableExecutableDir?: string
  executableDir: string
  appDataDir: string
  pathExists: (path: string) => boolean
}

/**
 * Pure resolution of the app data directory so the precedence rules can be
 * covered without launching Electron: explicit override, portable package,
 * then the platform application-data directory.
 */
export function resolveAppDataDirectory(environment: AppPathEnvironment): {
  dataDir: string
  portable: boolean
} {
  const override = environment.userDataOverride?.trim()
  if (override) {
    return { dataDir: resolve(override), portable: false }
  }

  if (environment.isPackaged) {
    const portableExecutableDir = environment.portableExecutableDir?.trim()
    const portableFlag = join(environment.executableDir, 'portable.flag')

    if (portableExecutableDir) {
      return { dataDir: join(portableExecutableDir, 'data'), portable: true }
    }
    if (environment.pathExists(portableFlag)) {
      return { dataDir: join(environment.executableDir, 'data'), portable: true }
    }
  }

  return { dataDir: join(environment.appDataDir, APP_PRODUCT_NAME), portable: false }
}

function resolveDataDirectory(): { dataDir: string; portable: boolean } {
  return resolveAppDataDirectory({
    userDataOverride: process.env.BIU_USER_DATA_DIR,
    isPackaged: app.isPackaged,
    portableExecutableDir: process.env.PORTABLE_EXECUTABLE_DIR,
    executableDir: dirname(process.execPath),
    appDataDir: app.getPath('appData'),
    pathExists: existsSync
  })
}

export function initializeAppPaths(): AppPaths {
  const { dataDir, portable } = resolveDataDirectory()
  const logsDir = join(dataDir, 'logs')
  const crashDumpsDir = join(dataDir, 'crashes')

  mkdirSync(dataDir, { recursive: true })
  mkdirSync(logsDir, { recursive: true })
  mkdirSync(crashDumpsDir, { recursive: true })

  app.setPath('userData', dataDir)
  app.setPath('logs', logsDir)
  app.setPath('crashDumps', crashDumpsDir)

  cachedPaths = {
    dataDir,
    configFile: join(dataDir, 'config.json'),
    databaseFile: join(dataDir, 'library.db'),
    logsDir,
    crashDumpsDir,
    portable
  }

  return cachedPaths
}

export function getAppPaths(): AppPaths {
  if (!cachedPaths) {
    throw new Error('App paths have not been initialized')
  }
  return cachedPaths
}
