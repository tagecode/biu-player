/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Arch } from 'builder-util'
import { pruneNativePrebuilds } from './prune-native-prebuilds.mjs'

function archName(arch) {
  if (arch === Arch.x64) return 'x64'
  if (arch === Arch.arm64) return 'arm64'
  throw new Error(`Unsupported package architecture: ${arch}`)
}

export default async function afterPack(context) {
  const platform = context.electronPlatformName
  const arch = archName(context.arch)
  const prebuildDir = join(
    context.appOutDir,
    platform === 'darwin'
      ? `${context.packager.appInfo.productFilename}.app/Contents/Resources`
      : 'resources',
    'app.asar.unpacked',
    'node_modules',
    'better-sqlite3',
    'prebuilds'
  )

  if (!existsSync(prebuildDir)) {
    throw new Error(`better-sqlite3 prebuilds were not packaged: ${prebuildDir}`)
  }

  const kept = pruneNativePrebuilds(prebuildDir, platform, arch)
  console.log(`  • pruned unused better-sqlite3 prebuilds, kept ${kept}`)
}
