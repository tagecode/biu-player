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

function resolveDataDirectory(): { dataDir: string; portable: boolean } {
  const override = process.env.BIU_USER_DATA_DIR?.trim()
  if (override) {
    return { dataDir: resolve(override), portable: false }
  }

  if (app.isPackaged) {
    const portableExecutableDir = process.env.PORTABLE_EXECUTABLE_DIR?.trim()
    const executableDir = dirname(process.execPath)
    const portableFlag = join(executableDir, 'portable.flag')

    if (portableExecutableDir) {
      return { dataDir: join(portableExecutableDir, 'data'), portable: true }
    }
    if (existsSync(portableFlag)) {
      return { dataDir: join(executableDir, 'data'), portable: true }
    }
  }

  return { dataDir: join(app.getPath('appData'), APP_PRODUCT_NAME), portable: false }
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
