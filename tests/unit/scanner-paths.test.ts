import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { join, resolve } from 'node:path'
import { isExcludedDirectory } from '../../src/main/services/scanner-paths'

describe('isExcludedDirectory', () => {
  it('matches an excluded directory and its descendants', () => {
    const excluded = resolve('/music/live')
    expect(isExcludedDirectory(excluded, [excluded])).toBe(true)
    expect(isExcludedDirectory(join(excluded, '2024', 'song.flac'), [excluded])).toBe(true)
  })

  it('does not match sibling names sharing a prefix', () => {
    expect(isExcludedDirectory(resolve('/music/live-records'), [resolve('/music/live')])).toBe(
      false
    )
  })

  it('ignores empty entries and supports multiple roots', () => {
    const excluded = [resolve('/music/live'), '  ', resolve('/music/private')]
    expect(isExcludedDirectory(resolve('/music/live/a'), excluded)).toBe(true)
    expect(isExcludedDirectory(resolve('/music/private/b'), excluded)).toBe(true)
    expect(isExcludedDirectory(resolve('/music/public'), excluded)).toBe(false)
  })

  it('handles a root directory exclusion', () => {
    if (process.platform === 'win32') return
    expect(isExcludedDirectory('/music/song.mp3', ['/'])).toBe(true)
  })

  it('treats Windows 8.3 short paths as the same directory as the long path', () => {
    if (process.platform !== 'win32') return

    const directory = mkdtempSync(join(tmpdir(), 'biu-exclude-'))
    try {
      const shortPath = realpathSync(directory)
      const longPath = realpathSync.native(directory)
      if (shortPath.toLowerCase() === longPath.toLowerCase()) return

      expect(isExcludedDirectory(join(longPath, 'nested'), [shortPath])).toBe(true)
      expect(isExcludedDirectory(join(shortPath, 'nested'), [longPath])).toBe(true)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
