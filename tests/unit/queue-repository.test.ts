import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { DatabaseService } from '../../src/main/services/database'
import { QueueRepository } from '../../src/main/services/queue-repository'

let service: DatabaseService
let database: Database.Database
let repository: QueueRepository
let firstId: number
let secondId: number

beforeEach(() => {
  service = new DatabaseService(':memory:')
  database = service.getDb()
  const directory = database
    .prepare('INSERT INTO directories (path, added_at, last_scanned_at) VALUES (?, ?, ?)')
    .run('/music', 1, 1)
  const insertTrack = database.prepare(
    `INSERT INTO tracks
       (path, directory_id, filename, title, added_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
  firstId = Number(
    insertTrack.run('/music/a.mp3', directory.lastInsertRowid, 'a.mp3', 'Alpha', 1, 1)
      .lastInsertRowid
  )
  secondId = Number(
    insertTrack.run('/music/b.mp3', directory.lastInsertRowid, 'b.mp3', 'Beta', 1, 1)
      .lastInsertRowid
  )
  repository = new QueueRepository(database)
})

afterEach(() => {
  service.close()
})

describe('QueueRepository', () => {
  it('starts empty and replaces the whole persisted queue', () => {
    expect(repository.load()).toEqual([])

    repository.save([firstId, secondId])
    expect(repository.load()).toEqual([firstId, secondId])

    repository.save([secondId])
    expect(repository.load()).toEqual([secondId])

    repository.save([])
    expect(repository.load()).toEqual([])
  })

  it('preserves duplicate queue entries in order when the track exists', () => {
    repository.save([secondId, firstId, secondId])
    expect(repository.load()).toEqual([secondId, firstId, secondId])
  })
})
