import { statSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { AUDIO_EXTENSIONS } from '@shared/library'
import type { OpenRequestAction } from '@shared/types'

const AUDIO_EXTENSION_SET = new Set<string>(AUDIO_EXTENSIONS)

export interface ParsedOpenRequest {
  paths: string[]
  action: OpenRequestAction
}

export function parseOpenRequestArgs(
  commandLine: string[],
  workingDirectory: string,
  isDefaultApp: boolean
): ParsedOpenRequest | null {
  let action: OpenRequestAction = 'play'
  let appPathSkipped = !isDefaultApp
  let afterDoubleDash = false
  const paths = new Set<string>()

  for (let index = 1; index < commandLine.length; index += 1) {
    const arg = commandLine[index]
    if (!afterDoubleDash && arg === '--') {
      afterDoubleDash = true
      continue
    }
    if (!afterDoubleDash && arg.startsWith('-')) {
      if (arg === '--play') action = 'play'
      else if (arg === '--enqueue') action = 'enqueue'
      continue
    }
    if (!appPathSkipped) {
      appPathSkipped = true
      continue
    }
    if (!arg) continue

    const absolute = resolve(workingDirectory, arg)
    try {
      const info = statSync(absolute)
      if (info.isDirectory()) {
        paths.add(absolute)
      } else if (info.isFile()) {
        const extension = extname(absolute).slice(1).toLowerCase()
        if (AUDIO_EXTENSION_SET.has(extension)) {
          paths.add(absolute)
        }
      }
    } catch {
      // Launchers and Chromium can pass arguments that are not filesystem paths.
    }
  }

  return paths.size > 0 ? { paths: [...paths], action } : null
}
