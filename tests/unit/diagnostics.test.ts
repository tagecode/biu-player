import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import type { AppPaths } from '../../src/main/services/app-paths'
import { writeCrashNotice } from '../../src/main/services/crash-tracker'
import { DiagnosticsService, redactDiagnosticText } from '../../src/main/services/diagnostics'
import type { AppInfo } from '../../src/shared/types'

const directories: string[] = []

function makePaths(): AppPaths {
  const dataDir = mkdtempSync(join(tmpdir(), 'biu-diagnostics-'))
  directories.push(dataDir)
  return {
    dataDir,
    configFile: join(dataDir, 'config.json'),
    databaseFile: join(dataDir, 'library.db'),
    logsDir: join(dataDir, 'logs'),
    crashDumpsDir: join(dataDir, 'crashes'),
    portable: false
  }
}

function appInfo(): AppInfo {
  return {
    name: 'BiuPlayer',
    displayName: '博音音乐播放器',
    version: '0.1.0',
    electron: '44.13.3',
    chrome: '142.0.0.0',
    node: '24.21.0',
    platform: 'darwin',
    arch: 'x64',
    userDataPath: '/Users/test/Library/Application Support/BiuPlayer',
    isPackaged: false,
    isPortable: false,
    isE2E: true
  }
}

afterEach(() => {
  while (directories.length > 0) {
    rmSync(directories.pop()!, { recursive: true, force: true })
  }
})

describe('redactDiagnosticText', () => {
  it('replaces the data directory and home directory with placeholders', () => {
    const text = '/home/tester/.config/BiuPlayer/logs/main.log and /home/tester/Music/song.flac'
    expect(
      redactDiagnosticText(text, { dataDir: '/home/tester/.config/BiuPlayer' }, '/home/tester')
    ).toBe('<app-data>/logs/main.log and ~/Music/song.flac')
  })
})

describe('DiagnosticsService', () => {
  it('exports logs, config and crash summaries without the database or raw dumps', () => {
    const paths = makePaths()
    mkdirSync(paths.logsDir, { recursive: true })
    mkdirSync(paths.crashDumpsDir, { recursive: true })
    writeFileSync(paths.configFile, '{"theme":"dark"}', 'utf8')
    writeFileSync(paths.databaseFile, 'not included')
    writeFileSync(
      join(paths.logsDir, 'main.log'),
      `log at ${paths.dataDir} and ${homedir()}/Music/private.flac`,
      'utf8'
    )
    writeFileSync(join(paths.crashDumpsDir, 'renderer.dmp'), 'dump')
    writeCrashNotice(paths, { source: 'renderer', reason: 'crashed', at: 100 })

    const service = new DiagnosticsService({
      paths,
      getAppInfo: appInfo
    })
    service.initializeCrashNotice({ source: 'renderer', reason: 'crashed', at: 100 })
    expect(service.takeCrashNotice()).toEqual({ source: 'renderer', reason: 'crashed', at: 100 })
    expect(service.takeCrashNotice()).toBeNull()

    const result = service.createBundle()
    expect(result.redacted).toBe(true)
    expect(result.path.endsWith('.zip')).toBe(true)
    expect(existsSync(result.path)).toBe(true)
    expect(result.files).toBe(5)

    const archive = unzipSync(readFileSync(result.path))
    expect(Object.keys(archive).sort()).toEqual([
      'config.json',
      'crash-notice.json',
      'crash-summary.json',
      'logs/main.log',
      'report.json'
    ])
    expect(archive['library.db']).toBeUndefined()
    expect(archive['crashes/renderer.dmp']).toBeUndefined()

    const report = JSON.parse(strFromU8(archive['report.json'])) as {
      redacted: boolean
      paths: { userData: string }
      logs: { included: string[]; skipped: string[] }
      crashDumps: Array<{ path: string }>
      lastCrashNotice: { reason: string }
    }
    expect(report.redacted).toBe(true)
    expect(report.paths.userData).toBe('<app-data>')
    expect(report.logs.included).toEqual(['main.log'])
    expect(report.crashDumps).toEqual([{ path: 'renderer.dmp', bytes: 4 }])
    expect(report.lastCrashNotice.reason).toBe('crashed')

    const log = strFromU8(archive['logs/main.log'])
    expect(log).not.toContain(paths.dataDir)
    expect(log).not.toContain(homedir())
    expect(log).toContain('<app-data>')
    expect(log).toContain('~')
  })

  it('keeps original paths when redaction is disabled', () => {
    const paths = makePaths()
    mkdirSync(paths.logsDir, { recursive: true })
    writeFileSync(join(paths.logsDir, 'main.log'), `log at ${paths.dataDir}`, 'utf8')

    const service = new DiagnosticsService({
      paths,
      getAppInfo: appInfo
    })
    const result = service.createBundle({ redactPaths: false })
    expect(result.redacted).toBe(false)

    const archive = unzipSync(readFileSync(result.path))
    expect(strFromU8(archive['logs/main.log'])).toContain(paths.dataDir)
    const report = JSON.parse(strFromU8(archive['report.json'])) as {
      redacted: boolean
      paths: { userData: string }
    }
    expect(report.redacted).toBe(false)
    expect(report.paths.userData).toBe(paths.dataDir)
  })
})
