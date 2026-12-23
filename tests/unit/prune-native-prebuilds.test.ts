import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  pruneNativePrebuilds,
  resolveBetterSqlite3Prebuild
} from '../../scripts/prune-native-prebuilds.mjs'

const temporaryDirectories: string[] = []

function makePrebuildDir(): string {
  const directory = mkdtempSync(join(tmpdir(), 'biu-prebuilds-'))
  temporaryDirectories.push(directory)
  for (const name of [
    'darwin-arm64.node',
    'darwin-x64.node',
    'linux-arm64.node',
    'linux-x64.node',
    'linuxmusl-arm64.node',
    'linuxmusl-x64.node',
    'win32-arm64.node',
    'win32-x64.node'
  ]) {
    writeFileSync(join(directory, name), name)
  }
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('resolveBetterSqlite3Prebuild', () => {
  it('keeps the Windows x64 prebuild', () => {
    expect(resolveBetterSqlite3Prebuild('win32', 'x64')).toBe('win32-x64.node')
  })

  it('keeps the matching macOS and Linux glibc prebuilds', () => {
    expect(resolveBetterSqlite3Prebuild('darwin', 'arm64')).toBe('darwin-arm64.node')
    expect(resolveBetterSqlite3Prebuild('linux', 'x64')).toBe('linux-x64.node')
  })
})

describe('pruneNativePrebuilds', () => {
  it('removes every better-sqlite3 prebuild except the current platform binary', () => {
    const directory = makePrebuildDir()

    pruneNativePrebuilds(directory, 'win32', 'x64')

    expect(readdirSync(directory).sort()).toEqual(['win32-x64.node'])
  })
})
