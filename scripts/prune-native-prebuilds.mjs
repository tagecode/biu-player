/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const PREBUILD_TARGETS = {
  'win32-x64': 'win32-x64.node',
  'win32-arm64': 'win32-arm64.node',
  'darwin-x64': 'darwin-x64.node',
  'darwin-arm64': 'darwin-arm64.node',
  'linux-x64': 'linux-x64.node',
  'linux-arm64': 'linux-arm64.node'
}

export function resolveBetterSqlite3Prebuild(platform, arch) {
  const target = PREBUILD_TARGETS[`${platform}-${arch}`]
  if (!target) {
    throw new Error(`Unsupported better-sqlite3 target: ${platform}-${arch}`)
  }
  return target
}

export function pruneNativePrebuilds(prebuildDir, platform, arch) {
  const keep = resolveBetterSqlite3Prebuild(platform, arch)
  for (const name of readdirSync(prebuildDir)) {
    if (name !== keep) {
      rmSync(join(prebuildDir, name), { force: true })
    }
  }
  return keep
}
