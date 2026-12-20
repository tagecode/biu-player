import { app } from 'electron'
import type { AppInfo } from '@shared/types'
import { APP_DISPLAY_NAME, APP_PRODUCT_NAME, type AppPaths } from './app-paths'

export function getAppInfo(appPaths: AppPaths): AppInfo {
  return {
    name: APP_PRODUCT_NAME,
    displayName: APP_DISPLAY_NAME,
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    userDataPath: appPaths.dataDir,
    isPackaged: app.isPackaged,
    isPortable: appPaths.portable,
    isE2E: process.env.BIU_E2E === '1'
  }
}
