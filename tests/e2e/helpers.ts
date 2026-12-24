import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { ScanProgress } from '../../src/shared/library'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { MIGRATIONS } from '../../src/main/services/database'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface RunningApp {
  app: ElectronApplication
  page: Page
  userDataDir: string
}

export interface AppLaunchOptions {
  /** Use the test-only null output backend. Defaults to true for deterministic CI. */
  audioNull?: boolean
}

const require = createRequire(join(process.cwd(), 'package.json'))
export const electronExecutable = require('electron') as string

export function makeUserDataDir(): string {
  return mkdtempSync(join(tmpdir(), 'biu-player-e2e-'))
}

export function createAppEnv(
  userDataDir: string,
  options: AppLaunchOptions = {}
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  delete env.ELECTRON_RUN_AS_NODE
  env.BIU_E2E = '1'
  env.BIU_USER_DATA_DIR = userDataDir
  if (options.audioNull === false) {
    delete env.BIU_AUDIO_NULL
  } else {
    env.BIU_AUDIO_NULL = '1'
  }
  env.BIU_AUDIO_LOG = 'silent'
  return env
}

export async function launchApp(
  userDataDir: string,
  options: AppLaunchOptions = {}
): Promise<RunningApp> {
  const env = createAppEnv(userDataDir, options)

  const args: string[] = []
  if (process.env.BIU_E2E_NO_SANDBOX === '1') args.push('--no-sandbox')
  const packagedExecutable = process.env.BIU_E2E_EXECUTABLE?.trim()
  const app = await electron.launch({
    executablePath: packagedExecutable || electronExecutable,
    args: packagedExecutable ? args : [...args, process.cwd()],
    env
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')

  return { app, page, userDataDir }
}

export function removeUserDataDir(userDataDir: string): void {
  rmSync(userDataDir, { recursive: true, force: true })
}

export function seedLibrary(userDataDir: string, count: number): void {
  const database = new Database(join(userDataDir, 'library.db'))
  try {
    database.pragma('foreign_keys = ON')
    database.exec(MIGRATIONS[0].sql)
    database.pragma('user_version = 1')

    const now = Date.now()
    const directory = database
      .prepare('INSERT INTO directories (path, added_at, last_scanned_at) VALUES (?, ?, ?)')
      .run('/e2e/library', now, now)
    const directoryId = Number(directory.lastInsertRowid)
    const insertTrack = database.prepare(`
      INSERT INTO tracks (
        path, directory_id, filename, title, artist, album, album_artist, genre,
        year, track_no, disc_no, duration_ms, format, sample_rate, bit_depth,
        channels, bitrate, file_size, mtime_ms, added_at, updated_at,
        search_text, pinyin, pinyin_initials
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const insertAll = database.transaction((total: number) => {
      for (let index = 1; index <= total; index += 1) {
        const padded = String(index).padStart(6, '0')
        const title = `Track ${padded}`
        insertTrack.run(
          `/e2e/library/track-${padded}.mp3`,
          directoryId,
          `track-${padded}.mp3`,
          title,
          'E2E Artist',
          'E2E Album',
          'E2E Album Artist',
          'Electronic',
          2024,
          ((index - 1) % 99) + 1,
          1,
          180_000,
          'mp3',
          44_100,
          16,
          2,
          320_000,
          1024,
          now,
          now,
          now,
          `${title} E2E Artist E2E Album E2E Album Artist Electronic`.toLowerCase(),
          '',
          ''
        )
      }
    })
    insertAll(count)
  } finally {
    database.close()
  }
}

export function seedPlaylist(userDataDir: string, count: number, name = 'E2E playlist'): number {
  const database = new Database(join(userDataDir, 'library.db'))
  try {
    const now = Date.now()
    const playlist = database
      .prepare(
        'INSERT INTO playlists (name, sort_order, created_at, updated_at) VALUES (?, (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM playlists), ?, ?)'
      )
      .run(name, now, now)
    const playlistId = Number(playlist.lastInsertRowid)
    const insert = database.prepare(
      'INSERT INTO playlist_items (playlist_id, track_id, sort_order, added_at) VALUES (?, ?, ?, ?)'
    )
    const tracks = database
      .prepare('SELECT id FROM tracks ORDER BY id LIMIT ?')
      .all(count) as Array<{ id: number }>
    database.transaction(() => {
      tracks.forEach((track, index) => insert.run(playlistId, track.id, index + 1, now))
    })()
    return playlistId
  } finally {
    database.close()
  }
}

export function writeSineWav(path: string, seconds = 2, sampleRate = 44100, channels = 2): void {
  const frameCount = sampleRate * seconds
  const dataSize = frameCount * channels * 2
  const buffer = Buffer.alloc(44 + dataSize)

  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * channels * 2, 28)
  buffer.writeUInt16LE(channels * 2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)

  for (let frame = 0; frame < frameCount; frame++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * frame) / sampleRate) * 0.2 * 32767)
    for (let channel = 0; channel < channels; channel++) {
      buffer.writeInt16LE(sample, 44 + (frame * channels + channel) * 2)
    }
  }

  writeFileSync(path, buffer)
}

export async function waitForScan(page: Page, timeoutMs = 15_000): Promise<ScanProgress> {
  return page.evaluate(async (timeout) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const progress = await window.biu.library.getProgress()
      if (
        progress.phase === 'completed' ||
        progress.phase === 'error' ||
        progress.phase === 'cancelled'
      ) {
        return progress
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error('Timed out waiting for library scan')
  }, timeoutMs)
}

export async function scanLibrary(page: Page): Promise<ScanProgress> {
  await page.evaluate(async () => {
    await window.biu.library.startScan()
  })
  return waitForScan(page)
}
