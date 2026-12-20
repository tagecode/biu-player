import type Database from 'better-sqlite3'

export class QueueRepository {
  constructor(private readonly database: Database.Database) {}

  load(): number[] {
    const rows = this.database
      .prepare(
        `SELECT qi.track_id
         FROM queue_items qi
         JOIN tracks t ON t.id = qi.track_id
         ORDER BY qi.sort_order ASC, qi.id ASC`
      )
      .all() as Array<{ track_id: number }>
    return rows.map((row) => row.track_id)
  }

  save(trackIds: number[]): void {
    const apply = this.database.transaction((ids: number[]) => {
      this.database.prepare('DELETE FROM queue_items').run()
      const insert = this.database.prepare(
        `INSERT INTO queue_items (track_id, sort_order, source_playlist_id, added_at)
         VALUES (?, ?, NULL, ?)`
      )
      const now = Date.now()
      ids.forEach((trackId, index) => {
        insert.run(trackId, index, now)
      })
    })
    apply(trackIds)
  }
}
