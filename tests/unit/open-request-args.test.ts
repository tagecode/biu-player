import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseOpenRequestArgs } from '../../src/main/services/open-request-args'

const temporaryDirectories: string[] = []

function makeFiles(): { base: string; song: string; folder: string } {
  const base = mkdtempSync(join(tmpdir(), 'biu-open-args-'))
  temporaryDirectories.push(base)
  const song = join(base, 'song.mp3')
  const folder = join(base, 'music')
  writeFileSync(song, '')
  writeFileSync(join(base, 'notes.txt'), '')
  mkdirSync(folder)
  return { base, song, folder }
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('parseOpenRequestArgs', () => {
  it('accepts packaged app file arguments and actions', () => {
    const { base, song, folder } = makeFiles()

    expect(
      parseOpenRequestArgs(
        ['/Applications/BiuPlayer.app/Contents/MacOS/BiuPlayer', song, folder, '--enqueue'],
        base,
        false
      )
    ).toEqual({ paths: [song, folder], action: 'enqueue' })
  })

  it('skips the dev app path even when Chromium flags precede it', () => {
    const { base, song } = makeFiles()

    expect(
      parseOpenRequestArgs(
        ['/path/to/Electron', '--no-sandbox', '/path/to/app', song, '--play'],
        base,
        true
      )
    ).toEqual({ paths: [song], action: 'play' })
  })

  it('resolves relative paths and ignores non-audio files', () => {
    const { base, song } = makeFiles()
    const relativeSong = song.slice(base.length + 1)

    expect(
      parseOpenRequestArgs(
        ['/path/to/Electron', '/path/to/app', 'notes.txt', relativeSong],
        base,
        true
      )
    ).toEqual({ paths: [song], action: 'play' })
  })

  it('returns null when no filesystem arguments are useful', () => {
    const { base } = makeFiles()

    expect(
      parseOpenRequestArgs(['/path/to/Electron', '/path/to/app', '--play', '--unknown'], base, true)
    ).toBeNull()
    expect(parseOpenRequestArgs(['/Applications/BiuPlayer'], base, false)).toBeNull()
  })
})
