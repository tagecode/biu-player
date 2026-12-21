import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseService, MIGRATIONS } from '../../src/main/services/database'

const temporaryDirectories: string[] = []

function makeDatabasePath(): string {
  const directory = mkdtempSync(join(tmpdir(), 'biu-db-'))
  temporaryDirectories.push(directory)
  return join(directory, 'library.db')
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('DatabaseService', () => {
  it('creates the full v1 schema in memory', () => {
    const service = new DatabaseService(':memory:')

    try {
      const database = service.getDb()
      const tables = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all() as Array<{ name: string }>

      expect(tables.map((table) => table.name)).toEqual([
        'directories',
        'playlist_items',
        'playlists',
        'queue_items',
        'settings',
        'tracks'
      ])
      expect(database.pragma('user_version', { simple: true })).toBe(
        MIGRATIONS[MIGRATIONS.length - 1].version
      )
      expect(database.pragma('foreign_keys', { simple: true })).toBe(1)
    } finally {
      service.close()
    }
  })

  it('reopens a persisted library without losing rows', () => {
    const file = makeDatabasePath()
    const first = new DatabaseService(file)

    first
      .getDb()
      .prepare('INSERT INTO directories (path, added_at) VALUES (?, ?)')
      .run('/music', Date.now())
    first.close()

    const second = new DatabaseService(file)

    try {
      expect(second.getDb().prepare('SELECT COUNT(*) AS count FROM directories').get()).toEqual({
        count: 1
      })
      expect(second.getDb().pragma('journal_mode', { simple: true })).toBe('wal')
    } finally {
      second.close()
    }
  })

  it('quarantines a corrupt database and starts with a fresh schema', () => {
    const file = makeDatabasePath()
    writeFileSync(file, 'definitely not a sqlite database')

    const service = new DatabaseService(file)
    try {
      expect(service.quarantinedFile).toMatch(/library\.db\.corrupt-\d+$/)
      expect(existsSync(service.quarantinedFile ?? '')).toBe(true)
      expect(readFileSync(service.quarantinedFile ?? '', 'utf8')).toBe(
        'definitely not a sqlite database'
      )
      expect(service.getDb().prepare('SELECT COUNT(*) AS count FROM directories').get()).toEqual({
        count: 0
      })
      expect(service.getDb().pragma('user_version', { simple: true })).toBe(1)
    } finally {
      service.close()
    }
  })

  it('adopts an unversioned database that already has the current v1 schema', () => {
    const file = makeDatabasePath()
    const first = new DatabaseService(file)
    first
      .getDb()
      .prepare('INSERT INTO directories (path, added_at) VALUES (?, ?)')
      .run('/music', Date.now())
    first.close()

    const versionless = new Database(file)
    versionless.pragma('user_version = 0')
    versionless.close()

    const reopened = new DatabaseService(file)
    try {
      expect(reopened.legacyFile).toBeNull()
      expect(reopened.getDb().pragma('user_version', { simple: true })).toBe(1)
      expect(reopened.getDb().prepare('SELECT COUNT(*) AS count FROM directories').get()).toEqual({
        count: 1
      })
    } finally {
      reopened.close()
    }
  })

  it('quarantines an unversioned legacy schema and starts with a fresh v1 library', () => {
    const file = makeDatabasePath()
    const legacy = new Database(file)
    legacy.exec(`
      CREATE TABLE folders (id INTEGER PRIMARY KEY, path TEXT NOT NULL);
      CREATE TABLE tracks (id INTEGER PRIMARY KEY, folder_id INTEGER, path TEXT NOT NULL);
      CREATE TABLE schema_migrations (version INTEGER, applied_at TEXT);
      INSERT INTO folders (id, path) VALUES (1, '/legacy/music');
      INSERT INTO tracks (id, folder_id, path) VALUES (1, 1, '/legacy/music/song.mp3');
      INSERT INTO schema_migrations (version, applied_at) VALUES (5, '2026-11-26 16:42:47');
    `)
    legacy.close()

    const service = new DatabaseService(file)
    try {
      expect(service.legacyFile).toMatch(/library\.db\.legacy-\d+$/)
      expect(existsSync(service.legacyFile ?? '')).toBe(true)
      expect(service.getDb().pragma('user_version', { simple: true })).toBe(1)
      expect(
        service
          .getDb()
          .prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE name = 'folders'")
          .get()
      ).toEqual({ count: 0 })

      const preserved = new Database(service.legacyFile ?? '', { readonly: true })
      try {
        expect(preserved.prepare('SELECT path FROM folders').get()).toEqual({
          path: '/legacy/music'
        })
        expect(preserved.prepare('SELECT version FROM schema_migrations').get()).toEqual({
          version: 5
        })
      } finally {
        preserved.close()
      }
    } finally {
      service.close()
    }
  })

  it('sorts pending migrations and keeps a backup of the previous version', () => {
    const file = makeDatabasePath()
    const service = new DatabaseService(file, {
      migrations: [
        { version: 2, name: 'second', sql: 'CREATE TABLE second (id INTEGER);' },
        { version: 1, name: 'first', sql: 'CREATE TABLE first (id INTEGER);' }
      ]
    })

    try {
      expect(existsSync(`${file}.bak-v0`)).toBe(true)
      expect(service.getDb().pragma('user_version', { simple: true })).toBe(2)
      const tables = service
        .getDb()
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as Array<{ name: string }>
      expect(tables.map((table) => table.name)).toEqual(['first', 'second'])
    } finally {
      service.close()
    }
  })

  it('restores the previous database when a migration fails', () => {
    const file = makeDatabasePath()
    expect(
      () =>
        new DatabaseService(file, {
          migrations: [
            { version: 1, name: 'broken', sql: 'CREATE TABLE broken (id INTEGER); INVALID SQL;' }
          ]
        })
    ).toThrow()

    expect(existsSync(`${file}.bak-v0`)).toBe(true)
    const recovered = new DatabaseService(file, { migrations: [] })
    try {
      expect(recovered.getDb().pragma('user_version', { simple: true })).toBe(0)
      expect(
        recovered
          .getDb()
          .prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE name = 'broken'")
          .get()
      ).toEqual({ count: 0 })
    } finally {
      recovered.close()
    }
  })
})
