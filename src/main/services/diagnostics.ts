import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import type { AppInfo } from '@shared/types'
import type {
  CrashNotice,
  DiagnosticsExportOptions,
  DiagnosticsExportResult
} from '@shared/diagnostics'
import type { AppPaths } from './app-paths'
import { listCrashDumpFiles } from './crash-tracker'

const MAX_LOG_BYTES = 30 * 1024 * 1024
const MAX_SINGLE_LOG_BYTES = 12 * 1024 * 1024
const MAX_LOGS = 8
const CRASH_NOTICE_FILE = 'last-crash.json'

export interface DiagnosticsServiceOptions {
  paths: AppPaths
  getAppInfo: () => AppInfo
}

export function redactDiagnosticText(
  text: string,
  paths: Pick<AppPaths, 'dataDir'>,
  homeDirectory = homedir()
): string {
  return text.replaceAll(paths.dataDir, '<app-data>').replaceAll(homeDirectory, '~')
}

function readOptionalText(filePath: string): string | null {
  try {
    return readFileSync(filePath, 'utf8')
  } catch {
    return null
  }
}

function collectLogs(
  logsDir: string,
  redactPaths: boolean,
  paths: AppPaths
): { files: Record<string, Uint8Array>; names: string[]; skipped: string[] } {
  const files: Record<string, Uint8Array> = {}
  const names: string[] = []
  const skipped: string[] = []
  let total = 0
  let entries: Dirent[]
  try {
    entries = readdirSync(logsDir, { withFileTypes: true })
  } catch {
    return { files, names, skipped }
  }

  const filesOnly = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort((left, right) => right.localeCompare(left))

  for (const name of filesOnly) {
    if (names.length >= MAX_LOGS) {
      skipped.push(name)
      continue
    }
    const filePath = join(logsDir, name)
    let size: number
    try {
      size = statSync(filePath).size
    } catch {
      continue
    }
    if (size > MAX_SINGLE_LOG_BYTES || total + size > MAX_LOG_BYTES) {
      skipped.push(name)
      continue
    }
    const text = readOptionalText(filePath)
    if (text === null) continue
    files[`logs/${name}`] = strToU8(redactPaths ? redactDiagnosticText(text, paths) : text)
    names.push(name)
    total += size
  }

  return { files, names, skipped }
}

export class DiagnosticsService {
  private pendingCrashNotice: CrashNotice | null = null
  private lastCrashNotice: CrashNotice | null = null

  constructor(private readonly options: DiagnosticsServiceOptions) {}

  initializeCrashNotice(notice: CrashNotice | null): void {
    this.pendingCrashNotice = notice
    this.lastCrashNotice = notice
  }

  takeCrashNotice(): CrashNotice | null {
    const notice = this.pendingCrashNotice
    this.pendingCrashNotice = null
    return notice
  }

  createBundle(options: DiagnosticsExportOptions = {}): DiagnosticsExportResult {
    const { paths, getAppInfo } = this.options
    const redactPaths = options.redactPaths !== false
    const appInfo = getAppInfo()
    const logs = collectLogs(paths.logsDir, redactPaths, paths)
    const crashDumps = listCrashDumpFiles(paths.crashDumpsDir)
    const crashNoticeText = readOptionalText(join(paths.dataDir, CRASH_NOTICE_FILE))
    const configText = readOptionalText(paths.configFile)

    const report = {
      generatedAt: new Date().toISOString(),
      redacted: redactPaths,
      app: {
        name: appInfo.name,
        displayName: appInfo.displayName,
        version: appInfo.version,
        electron: appInfo.electron,
        chrome: appInfo.chrome,
        node: appInfo.node,
        platform: appInfo.platform,
        arch: appInfo.arch,
        isPackaged: appInfo.isPackaged,
        isPortable: appInfo.isPortable
      },
      paths: {
        userData: redactPaths ? '<app-data>' : paths.dataDir,
        logs: redactPaths ? '<app-data>/logs' : paths.logsDir,
        crashes: redactPaths ? '<app-data>/crashes' : paths.crashDumpsDir
      },
      logs: {
        included: logs.names,
        skipped: logs.skipped
      },
      crashDumps,
      crashNoticePresent: crashNoticeText !== null,
      lastCrashNotice: this.lastCrashNotice
    }

    const entries: Record<string, Uint8Array> = {
      'report.json': strToU8(JSON.stringify(report, null, 2)),
      'crash-summary.json': strToU8(
        JSON.stringify(
          {
            crashDumps: crashDumps.map((dump) => ({
              path: dump.path,
              bytes: dump.bytes
            })),
            crashNoticePresent: crashNoticeText !== null
          },
          null,
          2
        )
      )
    }

    if (configText !== null) {
      entries['config.json'] = strToU8(
        redactPaths ? redactDiagnosticText(configText, paths) : configText
      )
    }
    if (crashNoticeText !== null) {
      entries['crash-notice.json'] = strToU8(
        redactPaths ? redactDiagnosticText(crashNoticeText, paths) : crashNoticeText
      )
    }
    Object.assign(entries, logs.files)

    const archive = zipSync(entries, { level: 6 })
    const directory = join(paths.dataDir, 'diagnostics')
    mkdirSync(directory, { recursive: true })
    const target = join(
      directory,
      `biu-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.zip`
    )
    writeFileSync(target, archive)
    return {
      path: target,
      files: Object.keys(entries).length,
      bytes: archive.length,
      redacted: redactPaths
    }
  }
}
