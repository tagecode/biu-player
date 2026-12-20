import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, type ConfigIssue } from '@shared/config'
import type { AppConfig } from '@shared/types'
import { ConfigStore } from '../../src/main/services/config-store'

const temporaryDirectories: string[] = []

function makeConfigPath(): { directory: string; file: string } {
  const directory = mkdtempSync(join(tmpdir(), 'biu-config-'))
  temporaryDirectories.push(directory)
  return { directory, file: join(directory, 'config.json') }
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('ConfigStore', () => {
  it('writes defaults on first run and persists updates', () => {
    const { file } = makeConfigPath()
    const store = new ConfigStore(file)

    expect(store.get()).toEqual(DEFAULT_CONFIG)
    expect(existsSync(file)).toBe(true)

    const snapshots: AppConfig[] = []
    const unsubscribe = store.subscribe((snapshot) => snapshots.push(snapshot))

    const updated = store.update({
      theme: 'dark',
      layout: { showSidebar: false }
    })

    expect(updated.theme).toBe('dark')
    expect(updated.layout.showSidebar).toBe(false)
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]).toMatchObject({
      theme: 'dark',
      layout: { showSidebar: false }
    })

    unsubscribe()
    store.update({ theme: 'light' })

    expect(snapshots).toHaveLength(1)
    expect(snapshots[0].theme).toBe('dark')
    expect(JSON.parse(readFileSync(file, 'utf8')) as AppConfig).toMatchObject({
      theme: 'light',
      layout: { showSidebar: false }
    })
  })

  it('quarantines invalid JSON and recovers with defaults', () => {
    const { directory, file } = makeConfigPath()
    writeFileSync(file, '{not-json', 'utf8')

    const store = new ConfigStore(file)

    expect(store.recoveredFromCorruption).toBe(true)
    expect(store.get()).toEqual(DEFAULT_CONFIG)
    expect(existsSync(file)).toBe(true)
    expect(readdirSync(directory).some((name) => name.startsWith('config.json.corrupt-'))).toBe(
      true
    )
  })

  it('reports invalid values while applying normalized defaults', () => {
    const { file } = makeConfigPath()
    writeFileSync(
      file,
      JSON.stringify({
        theme: 'neon',
        layout: { sidebarWidth: 1 },
        playback: { volume: 9 }
      }),
      'utf8'
    )
    const issues: ConfigIssue[] = []
    const store = new ConfigStore(file, (issue) => issues.push(issue))

    expect(store.recoveredFromCorruption).toBe(false)
    expect(store.get().theme).toBe('light')
    expect(store.get().layout.sidebarWidth).toBe(200)
    expect(store.get().playback.volume).toBe(1)
    expect(issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(['theme', 'layout.sidebarWidth', 'playback.volume'])
    )
  })

  it('keeps the last valid file intact when a previous write was interrupted', () => {
    const { directory, file } = makeConfigPath()
    const saved = {
      ...DEFAULT_CONFIG,
      theme: 'dark' as const,
      playback: { ...DEFAULT_CONFIG.playback, volume: 0.4 }
    }
    writeFileSync(file, JSON.stringify(saved), 'utf8')
    writeFileSync(`${file}.1234.5678.tmp`, '{"theme":"light"', 'utf8')

    const store = new ConfigStore(file)

    expect(store.get().theme).toBe('dark')
    expect(store.get().playback.volume).toBe(0.4)
    expect(readdirSync(directory).some((name) => name === 'config.json.1234.5678.tmp')).toBe(true)
  })
})
