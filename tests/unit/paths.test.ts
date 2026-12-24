import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertPathInside,
  isPathInside,
  isRealPathInside,
  PathBoundaryError
} from '../../src/main/security/paths'

const temporaryDirectories: string[] = []

function makeRoot(): { base: string; root: string } {
  const base = mkdtempSync(join(tmpdir(), 'biu-paths-'))
  temporaryDirectories.push(base)
  const root = join(base, 'music')
  mkdirSync(root, { recursive: true })
  return { base, root }
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('path boundary helpers', () => {
  it('accepts the root and its descendants', () => {
    const { root } = makeRoot()
    const nested = join(root, 'artist', 'album', 'track.flac')

    expect(isPathInside(root, root)).toBe(true)
    expect(isPathInside(root, nested)).toBe(true)
    expect(assertPathInside(root, nested)).toBe(nested)
  })

  it('rejects siblings that merely share a prefix', () => {
    const { base, root } = makeRoot()
    const sibling = join(base, 'music-private', 'track.flac')

    expect(isPathInside(root, sibling)).toBe(false)
    expect(() => assertPathInside(root, sibling)).toThrow(PathBoundaryError)

    try {
      assertPathInside(root, sibling)
    } catch (error) {
      expect(error).toBeInstanceOf(PathBoundaryError)
      expect((error as PathBoundaryError).code).toBe('PATH_OUTSIDE_ALLOWED_ROOT')
    }
  })

  it('rejects traversal through ..', () => {
    const { root } = makeRoot()
    const escaped = join(root, '..', 'outside.flac')

    expect(isPathInside(root, escaped)).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('resolves symlinks before checking boundaries', () => {
    const { base, root } = makeRoot()
    const outside = join(base, 'outside')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'secret.flac'), 'not audio')
    const insideFile = join(root, 'inside.flac')
    writeFileSync(insideFile, 'not audio')
    const escapeLink = join(root, 'escape')
    symlinkSync(outside, escapeLink, 'dir')

    expect(isRealPathInside(root, insideFile)).toBe(true)
    expect(isRealPathInside(root, join(escapeLink, 'secret.flac'))).toBe(false)
  })

  it('accepts a file inside the root when Windows short and long paths are mixed', () => {
    if (process.platform !== 'win32') return

    const { root } = makeRoot()
    const insideFile = join(root, 'inside.flac')
    writeFileSync(insideFile, 'not audio')
    const longRoot = realpathSync.native(root)
    const shortFile = join(realpathSync(root), 'inside.flac')
    if (longRoot.toLowerCase() === realpathSync(root).toLowerCase()) return

    expect(isRealPathInside(longRoot, shortFile)).toBe(true)
    expect(isRealPathInside(realpathSync(root), join(longRoot, 'inside.flac'))).toBe(true)
  })
})
