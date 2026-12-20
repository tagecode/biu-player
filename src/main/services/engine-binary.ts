import { join } from 'node:path'

export interface EngineBinaryResolution {
  isPackaged: boolean
  resourcesPath: string
  appPath: string
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
}

export function engineBinaryName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'biu-audio-engine.exe' : 'biu-audio-engine'
}

export function resolveEngineBinaryPath(options: EngineBinaryResolution): string {
  const env = options.env ?? process.env
  const override = env.BIU_ENGINE_PATH?.trim()
  if (override) {
    return override
  }

  const name = engineBinaryName(options.platform)
  if (options.isPackaged) {
    return join(options.resourcesPath, 'engine', name)
  }
  return join(options.appPath, 'engine', 'build', name)
}
