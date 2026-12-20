import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
})
