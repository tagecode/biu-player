import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'

export interface Migration {
  version: number
  name: string
  sql: string
}

export interface DatabaseServiceOptions {
  migrations?: Migration[]
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial-library-schema',
    sql: `
      CREATE TABLE directories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL UNIQUE,
        added_at INTEGER NOT NULL,
        last_scanned_at INTEGER
      );

      CREATE TABLE tracks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL UNIQUE,
        directory_id INTEGER NOT NULL REFERENCES directories(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        artist TEXT NOT NULL DEFAULT '',
        album TEXT NOT NULL DEFAULT '',
        album_artist TEXT NOT NULL DEFAULT '',
        genre TEXT NOT NULL DEFAULT '',
        year INTEGER,
        track_no INTEGER,
        disc_no INTEGER,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        format TEXT NOT NULL DEFAULT '',
        sample_rate INTEGER,
        bit_depth INTEGER,
        channels INTEGER,
        bitrate INTEGER,
        file_size INTEGER NOT NULL DEFAULT 0,
        mtime_ms INTEGER NOT NULL DEFAULT 0,
        added_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        missing INTEGER NOT NULL DEFAULT 0,
        search_text TEXT NOT NULL DEFAULT '',
        pinyin TEXT NOT NULL DEFAULT '',
        pinyin_initials TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX idx_tracks_directory ON tracks(directory_id);
      CREATE INDEX idx_tracks_artist ON tracks(artist);
      CREATE INDEX idx_tracks_album ON tracks(album);
      CREATE INDEX idx_tracks_album_artist ON tracks(album_artist);
      CREATE INDEX idx_tracks_genre ON tracks(genre);
      CREATE INDEX idx_tracks_year ON tracks(year);
      CREATE INDEX idx_tracks_missing ON tracks(missing);

      CREATE TABLE playlists (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE playlist_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
        track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        added_at INTEGER NOT NULL
      );

      CREATE INDEX idx_playlist_items_playlist ON playlist_items(playlist_id, sort_order);
      CREATE INDEX idx_playlist_items_track ON playlist_items(track_id);

      CREATE TABLE queue_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        source_playlist_id INTEGER REFERENCES playlists(id) ON DELETE SET NULL,
        added_at INTEGER NOT NULL
      );

      CREATE INDEX idx_queue_items_order ON queue_items(sort_order);

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `
  }
]

function isCorruptionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const message = error.message.toLowerCase()
  return (
    message.includes('not a database') ||
    message.includes('disk image is malformed') ||
    message.includes('database disk image') ||
    message.includes('corrupt')
  )
}

export class DatabaseService {
  private database: Database.Database
  quarantinedFile: string | null = null
  private readonly filePath: string
  private readonly migrations: Migration[]

  constructor(filePath: string, options: DatabaseServiceOptions = {}) {
    this.filePath = filePath
    this.migrations = options.migrations ?? MIGRATIONS

    if (filePath !== ':memory:') {
      mkdirSync(dirname(filePath), { recursive: true })
    }

    this.database = this.openWithRecovery()
    this.database.pragma('journal_mode = WAL')
    this.database.pragma('synchronous = NORMAL')
    this.database.pragma('foreign_keys = ON')

    try {
      this.runMigrations()
    } catch (error) {
      this.database.close()
      throw error
    }
  }

  private openWithRecovery(): Database.Database {
    try {
      const database = new Database(this.filePath)
      const check = database.pragma('quick_check', { simple: true })
      if (check === 'ok') {
        return database
      }
      database.close()
      throw new Error('database disk image is malformed')
    } catch (error) {
      if (!isCorruptionError(error) || this.filePath === ':memory:') {
        throw error
      }

      const quarantine = `${this.filePath}.corrupt-${Date.now()}`
      try {
        if (existsSync(this.filePath)) {
          renameSync(this.filePath, quarantine)
        }
        rmSync(`${this.filePath}-wal`, { force: true })
        rmSync(`${this.filePath}-shm`, { force: true })
      } catch {
        // If the file cannot be quarantined, let the original open error surface.
        throw error
      }

      this.quarantinedFile = quarantine
      return new Database(this.filePath)
    }
  }

  private runMigrations(): void {
    const currentVersion = this.database.pragma('user_version', { simple: true }) as number
    const pending = [...this.migrations]
      .sort((left, right) => left.version - right.version)
      .filter((migration) => migration.version > currentVersion)

    if (pending.length === 0) return

    let backupPath: string | null = null
    if (this.filePath !== ':memory:') {
      this.database.pragma('wal_checkpoint(TRUNCATE)')
      backupPath = `${this.filePath}.bak-v${currentVersion}`
      copyFileSync(this.filePath, backupPath)
    }

    try {
      for (const migration of pending) {
        const apply = this.database.transaction(() => {
          this.database.exec(migration.sql)
          this.database.pragma(`user_version = ${migration.version}`)
        })
        apply()
      }
    } catch (error) {
      this.database.close()

      if (backupPath && existsSync(backupPath)) {
        rmSync(`${this.filePath}-wal`, { force: true })
        rmSync(`${this.filePath}-shm`, { force: true })
        copyFileSync(backupPath, this.filePath)
      }
      throw error
    }
  }

  getDb(): Database.Database {
    return this.database
  }

  close(): void {
    if (this.database.open) {
      this.database.close()
    }
  }
}
