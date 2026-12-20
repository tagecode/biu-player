import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  consumeCrashNotice,
  consumeNewCrashDumps,
  detectStartupCrash,
  listCrashDumpFiles,
  writeCrashNotice
} from '../../src/main/services/crash-tracker'

const directories: string[] = []

function makePaths(): { dataDir: string; crashDumpsDir: string } {
  const dataDir = mkdtempSync(join(tmpdir(), 'biu-crash-'))
  directories.push(dataDir)
  const crashDumpsDir = join(dataDir, 'crashes')
  mkdirSync(crashDumpsDir, { recursive: true })
  return { dataDir, crashDumpsDir }
}

afterEach(() => {
  while (directories.length > 0) {
    rmSync(directories.pop()!, { recursive: true, force: true })
  }
})

describe('crash notice marker', () => {
  it('writes and consumes the marker once', () => {
    const paths = makePaths()
    const marker = join(paths.dataDir, 'last-crash.json')

    writeCrashNotice(paths, {
      source: 'renderer',
      reason: 'crashed',
      exitCode: 139
    })

    expect(existsSync(marker)).toBe(true)
    const notice = consumeCrashNotice(paths)
    expect(notice).toMatchObject({
      source: 'renderer',
      reason: 'crashed',
      exitCode: 139
    })
    expect(notice?.at).toEqual(expect.any(Number))
    expect(consumeCrashNotice(paths)).toBeNull()
    expect(existsSync(marker)).toBe(false)
  })

  it('drops a corrupt marker instead of returning it', () => {
    const paths = makePaths()
    const marker = join(paths.dataDir, 'last-crash.json')
    writeFileSync(marker, '{"source":"renderer"}', 'utf8')

    expect(consumeCrashNotice(paths)).toBeNull()
    expect(existsSync(marker)).toBe(false)
  })
})

describe('crash dump scanning', () => {
  it('lists only dump files and reports new dumps once', () => {
    const paths = makePaths()
    writeFileSync(join(paths.crashDumpsDir, 'one.dmp'), 'one')
    mkdirSync(join(paths.crashDumpsDir, 'nested'))
    writeFileSync(join(paths.crashDumpsDir, 'nested', 'two.DMP.GZ'), 'two')
    writeFileSync(join(paths.crashDumpsDir, 'notes.txt'), 'ignore')

    expect(listCrashDumpFiles(paths.crashDumpsDir).map((dump) => dump.path)).toEqual([
      'nested/two.DMP.GZ',
      'one.dmp'
    ])

    const fresh = consumeNewCrashDumps(paths)
    expect(fresh.map((dump) => dump.path)).toEqual(['nested/two.DMP.GZ', 'one.dmp'])
    expect(consumeNewCrashDumps(paths)).toEqual([])

    writeFileSync(join(paths.crashDumpsDir, 'three.dmp'), 'three')
    expect(consumeNewCrashDumps(paths).map((dump) => dump.path)).toEqual(['three.dmp'])
  })

  it('prefers a renderer marker over a new dump', () => {
    const paths = makePaths()
    writeCrashNotice(paths, { source: 'renderer', reason: 'oom', at: 42 })
    writeFileSync(join(paths.crashDumpsDir, 'renderer.dmp'), 'dump')

    expect(detectStartupCrash(paths)).toEqual({
      source: 'renderer',
      reason: 'oom',
      at: 42
    })
    expect(detectStartupCrash(paths)).toBeNull()
  })

  it('maps a fresh dump to an unexpected-exit notice', () => {
    const paths = makePaths()
    writeFileSync(join(paths.crashDumpsDir, 'main.dmp'), 'dump')

    expect(detectStartupCrash(paths)).toMatchObject({
      source: 'main',
      reason: 'unexpected-exit'
    })
    expect(detectStartupCrash(paths)).toBeNull()
  })
})
