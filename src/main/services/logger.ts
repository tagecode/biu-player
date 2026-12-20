import log from 'electron-log/main'
import { join } from 'node:path'
import type { AppPaths } from './app-paths'

export function initializeLogging(paths: AppPaths): void {
  log.transports.file.resolvePathFn = () => join(paths.logsDir, 'main.log')
  log.transports.file.level = 'info'
  log.transports.file.maxSize = 5 * 1024 * 1024
  log.transports.console.level = process.env.NODE_ENV === 'development' ? 'debug' : 'warn'
  log.errorHandler.startCatching({ showDialog: false })
}
