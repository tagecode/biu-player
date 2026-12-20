import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { dirname } from 'node:path'
import {
  DEFAULT_CONFIG,
  mergeConfig,
  normalizeConfig,
  type ConfigIssue,
  type ConfigIssueReporter
} from '@shared/config'
import type { AppConfig, DeepPartial } from '@shared/types'

type ConfigListener = (config: AppConfig) => void

function clone<T>(value: T): T {
  return structuredClone(value)
}

function writeFileAtomic(filePath: string, content: string): void {
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  const descriptor = openSync(temporaryPath, 'w', 0o600)

  try {
    writeFileSync(descriptor, content, 'utf8')
    fsyncSync(descriptor)
  } finally {
    closeSync(descriptor)
  }

  renameSync(temporaryPath, filePath)
}

export class ConfigStore {
  private config: AppConfig
  private readonly listeners = new Set<ConfigListener>()
  readonly recoveredFromCorruption: boolean

  constructor(
    private readonly filePath: string,
    private readonly onIssue?: ConfigIssueReporter
  ) {
    mkdirSync(dirname(filePath), { recursive: true })
    const result = this.load()
    this.config = result.config
    this.recoveredFromCorruption = result.recovered

    if (result.shouldPersist) {
      this.persist()
    }
  }

  private reportIssue = (issue: ConfigIssue): void => {
    try {
      this.onIssue?.(issue)
    } catch {
      // A reporting callback must not prevent configuration recovery.
    }
  }

  private load(): { config: AppConfig; recovered: boolean; shouldPersist: boolean } {
    if (!existsSync(this.filePath)) {
      return { config: clone(DEFAULT_CONFIG), recovered: false, shouldPersist: true }
    }

    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as unknown
      return {
        config: normalizeConfig(parsed, this.reportIssue),
        recovered: false,
        shouldPersist: false
      }
    } catch {
      const corruptBackup = `${this.filePath}.corrupt-${Date.now()}.json`
      try {
        renameSync(this.filePath, corruptBackup)
      } catch {
        // The file can still be overwritten below if it cannot be renamed.
      }
      return { config: clone(DEFAULT_CONFIG), recovered: true, shouldPersist: true }
    }
  }

  get(): AppConfig {
    return clone(this.config)
  }

  update(patch: DeepPartial<AppConfig>): AppConfig {
    this.config = mergeConfig(this.config, patch, this.reportIssue)
    this.persist()
    const snapshot = this.get()
    for (const listener of this.listeners) {
      listener(snapshot)
    }
    return snapshot
  }

  subscribe(listener: ConfigListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private persist(): void {
    writeFileAtomic(this.filePath, `${JSON.stringify(this.config, null, 2)}\n`)
  }
}
