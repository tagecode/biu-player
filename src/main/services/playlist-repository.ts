import type Database from 'better-sqlite3'
import type { Track } from '@shared/types'
import type {
  PlaylistAddResult,
  PlaylistItem,
  PlaylistItemOrder,
  PlaylistQuery,
  PlaylistRestoreItem,
  PlaylistResult,
  PlaylistSortField,
  PlaylistSummary
} from '@shared/playlist'

interface PlaylistRow {
  id: number
  name: string
  sort_order: number
  created_at: number
  updated_at: number
  track_count: number
}

interface PlaylistItemRow {
  item_id: number
  playlist_id: number
  track_id: number
  item_sort_order: number
  item_added_at: number
  id: number
  path: string
  filename: string
  title: string
  artist: string
  album: string
  album_artist: string
  genre: string
  year: number | null
  track_no: number | null
  disc_no: number | null
  duration_ms: number
  format: string
  sample_rate: number | null
  bit_depth: number | null
  channels: number | null
  bitrate: number | null
  file_size: number
  mtime_ms: number
  added_at: number
  missing: number
}

interface RemovedItemRow {
  id: number
  track_id: number
  sort_order: number
  added_at: number
}

const TRACK_COLUMNS = `
  t.id, t.path, t.filename, t.title, t.artist, t.album, t.album_artist, t.genre,
  t.year, t.track_no, t.disc_no, t.duration_ms, t.format, t.sample_rate, t.bit_depth,
  t.channels, t.bitrate, t.file_size, t.mtime_ms, t.added_at, t.missing
`

const SORT_COLUMNS: Record<Exclude<PlaylistSortField, 'manual'>, string> = {
  title: "COALESCE(t.title, '') COLLATE NOCASE",
  artist: "COALESCE(t.artist, '') COLLATE NOCASE",
  album: "COALESCE(t.album, '') COLLATE NOCASE",
  albumArtist: "COALESCE(t.album_artist, '') COLLATE NOCASE",
  year: 'COALESCE(t.year, 0)',
  durationMs: 't.duration_ms',
  addedAt: 'pi.added_at',
  path: "COALESCE(t.path, '') COLLATE NOCASE"
}

function mapPlaylist(row: PlaylistRow): PlaylistSummary {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    trackCount: row.track_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapItem(row: PlaylistItemRow): PlaylistItem {
  const track: Track = {
    id: row.id,
    path: row.path,
    filename: row.filename,
    title: row.title,
    artist: row.artist,
    album: row.album,
    albumArtist: row.album_artist,
    genre: row.genre,
    year: row.year,
    trackNo: row.track_no,
    discNo: row.disc_no,
    durationMs: row.duration_ms,
    format: row.format,
    sampleRate: row.sample_rate,
    bitDepth: row.bit_depth,
    channels: row.channels,
    bitrate: row.bitrate,
    fileSize: row.file_size,
    mtimeMs: row.mtime_ms,
    addedAt: row.added_at,
    missing: Boolean(row.missing)
  }
  return {
    itemId: row.item_id,
    playlistId: row.playlist_id,
    trackId: row.track_id,
    sortOrder: row.item_sort_order,
    addedAt: row.item_added_at,
    track
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

function likePattern(value: string): string {
  return `%${escapeLike(value)}%`
}

function selectionPlaceholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ')
}

export class PlaylistRepository {
  constructor(private readonly database: Database.Database) {}

  private playlistRow(id: number): PlaylistRow | undefined {
    return this.database
      .prepare(
        `SELECT p.id, p.name, p.sort_order, p.created_at, p.updated_at,
          COUNT(pi.id) AS track_count
         FROM playlists p
         LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
         WHERE p.id = ?
         GROUP BY p.id`
      )
      .get(id) as PlaylistRow | undefined
  }

  private requirePlaylist(id: number): PlaylistRow {
    const row = this.playlistRow(id)
    if (!row) {
      throw new Error(`Playlist not found: ${id}`)
    }
    return row
  }

  private nextSortOrder(): number {
    const row = this.database
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS value FROM playlists')
      .get() as { value: number }
    return row.value + 1
  }

  private updateTimestamp(id: number, now: number): void {
    this.database.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(now, id)
  }

  list(): PlaylistSummary[] {
    const rows = this.database
      .prepare(
        `SELECT p.id, p.name, p.sort_order, p.created_at, p.updated_at,
          COUNT(pi.id) AS track_count
         FROM playlists p
         LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
         GROUP BY p.id
         ORDER BY p.sort_order ASC, p.id ASC`
      )
      .all() as PlaylistRow[]
    return rows.map(mapPlaylist)
  }

  get(id: number): PlaylistSummary | null {
    const row = this.playlistRow(id)
    return row ? mapPlaylist(row) : null
  }

  create(name: string): PlaylistSummary {
    const now = Date.now()
    const info = this.database
      .prepare(
        'INSERT INTO playlists (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)'
      )
      .run(name, this.nextSortOrder(), now, now)
    return mapPlaylist(this.requirePlaylist(Number(info.lastInsertRowid)))
  }

  rename(id: number, name: string): PlaylistSummary {
    const row = this.requirePlaylist(id)
    this.database
      .prepare('UPDATE playlists SET name = ?, updated_at = ? WHERE id = ?')
      .run(name, Date.now(), row.id)
    return mapPlaylist(this.requirePlaylist(id))
  }

  duplicate(id: number, name: string): PlaylistSummary {
    const source = this.requirePlaylist(id)
    const now = Date.now()
    const apply = this.database.transaction(() => {
      const info = this.database
        .prepare(
          'INSERT INTO playlists (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)'
        )
        .run(name, this.nextSortOrder(), now, now)
      const newId = Number(info.lastInsertRowid)
      this.database
        .prepare(
          `INSERT INTO playlist_items (playlist_id, track_id, sort_order, added_at)
           SELECT ?, track_id, sort_order, added_at
           FROM playlist_items
           WHERE playlist_id = ?
           ORDER BY sort_order ASC, id ASC`
        )
        .run(newId, source.id)
      return newId
    })
    return mapPlaylist(this.requirePlaylist(apply()))
  }

  remove(id: number): void {
    this.requirePlaylist(id)
    this.database.prepare('DELETE FROM playlists WHERE id = ?').run(id)
  }

  reorder(ids: number[]): PlaylistSummary[] {
    const apply = this.database.transaction((ordered: number[]) => {
      const statement = this.database.prepare('UPDATE playlists SET sort_order = ? WHERE id = ?')
      ordered.forEach((id, index) => statement.run(index, id))
    })
    apply(ids)
    return this.list()
  }

  getItems(query: PlaylistQuery): PlaylistResult {
    this.requirePlaylist(query.playlistId)
    const where = ['pi.playlist_id = ?']
    const params: Array<string | number> = [query.playlistId]
    const search = query.search?.trim()
    if (search) {
      where.push("t.search_text LIKE ? ESCAPE '\\'")
      params.push(likePattern(search.toLocaleLowerCase()))
    }
    const sortBy = query.sortBy ?? 'manual'
    const sortDirection = query.sortDirection === 'desc' ? 'desc' : 'asc'
    const direction = sortBy === 'manual' ? 'ASC' : sortDirection === 'desc' ? 'DESC' : 'ASC'
    const orderColumn = sortBy === 'manual' ? 'pi.sort_order' : SORT_COLUMNS[sortBy]
    const limit = Math.min(100000, Math.max(1, Math.floor(query.limit ?? 200)))
    const offset = Math.max(0, Math.floor(query.offset ?? 0))
    const whereSql = `WHERE ${where.join(' AND ')}`

    const rows = this.database
      .prepare(
        `SELECT pi.id AS item_id, pi.playlist_id, pi.track_id,
          pi.sort_order AS item_sort_order, pi.added_at AS item_added_at,
          ${TRACK_COLUMNS}
         FROM playlist_items pi
         JOIN tracks t ON t.id = pi.track_id
         ${whereSql}
         ORDER BY ${orderColumn} ${direction}, pi.id ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as PlaylistItemRow[]
    const totalRow = this.database
      .prepare(
        `SELECT COUNT(*) AS count
         FROM playlist_items pi
         JOIN tracks t ON t.id = pi.track_id
         ${whereSql}`
      )
      .get(...params) as { count: number }

    return {
      items: rows.map(mapItem),
      total: totalRow.count,
      limit,
      offset,
      sortBy,
      sortDirection: sortBy === 'manual' ? 'asc' : sortDirection
    }
  }

  getTrackIds(
    playlistId: number,
    options: Omit<PlaylistQuery, 'playlistId' | 'limit' | 'offset'> = {}
  ): number[] {
    this.requirePlaylist(playlistId)
    const where = ['pi.playlist_id = ?']
    const params: Array<string | number> = [playlistId]
    const search = options.search?.trim()
    if (search) {
      where.push("t.search_text LIKE ? ESCAPE '\\'")
      params.push(likePattern(search.toLocaleLowerCase()))
    }
    const sortBy = options.sortBy ?? 'manual'
    const direction =
      sortBy === 'manual' ? 'ASC' : options.sortDirection === 'desc' ? 'DESC' : 'ASC'
    const orderColumn = sortBy === 'manual' ? 'pi.sort_order' : SORT_COLUMNS[sortBy]
    const rows = this.database
      .prepare(
        `SELECT pi.track_id
         FROM playlist_items pi
         JOIN tracks t ON t.id = pi.track_id
         WHERE ${where.join(' AND ')}
         ORDER BY ${orderColumn} ${direction}, pi.id ASC`
      )
      .all(...params) as Array<{ track_id: number }>
    return rows.map((row) => row.track_id)
  }

  addTrackIds(playlistId: number, trackIds: number[]): PlaylistAddResult {
    this.requirePlaylist(playlistId)
    const now = Date.now()
    const apply = this.database.transaction(() => {
      const existingRows = this.database
        .prepare('SELECT track_id FROM playlist_items WHERE playlist_id = ?')
        .all(playlistId) as Array<{ track_id: number }>
      const seen = new Set(existingRows.map((row) => row.track_id))
      const maxRow = this.database
        .prepare(
          'SELECT COALESCE(MAX(sort_order), -1) AS value FROM playlist_items WHERE playlist_id = ?'
        )
        .get(playlistId) as { value: number }
      let sortOrder = maxRow.value + 1
      let added = 0
      let duplicates = 0
      let missing = 0
      const insert = this.database.prepare(
        `INSERT INTO playlist_items (playlist_id, track_id, sort_order, added_at)
         SELECT ?, id, ?, ? FROM tracks WHERE id = ?`
      )
      for (const trackId of trackIds) {
        if (seen.has(trackId)) {
          duplicates += 1
          continue
        }
        const result = insert.run(playlistId, sortOrder, now, trackId)
        if (result.changes === 0) {
          missing += 1
          continue
        }
        seen.add(trackId)
        sortOrder += 1
        added += 1
      }
      if (added > 0) {
        this.updateTimestamp(playlistId, now)
      }
      return { added, duplicates, missing }
    })
    return apply()
  }

  removeItems(playlistId: number, itemIds: number[]): PlaylistRestoreItem[] {
    this.requirePlaylist(playlistId)
    if (itemIds.length === 0) return []
    const now = Date.now()
    const apply = this.database.transaction(() => {
      const rows = this.database
        .prepare(
          `SELECT id, track_id, sort_order, added_at
           FROM playlist_items
           WHERE playlist_id = ? AND id IN (${selectionPlaceholders(itemIds.length)})
           ORDER BY sort_order ASC, id ASC`
        )
        .all(playlistId, ...itemIds) as RemovedItemRow[]
      if (rows.length === 0) return []
      this.database
        .prepare(
          `DELETE FROM playlist_items
           WHERE playlist_id = ? AND id IN (${selectionPlaceholders(itemIds.length)})`
        )
        .run(playlistId, ...itemIds)
      this.updateTimestamp(playlistId, now)
      return rows.map((row) => ({
        trackId: row.track_id,
        sortOrder: row.sort_order,
        addedAt: row.added_at
      }))
    })
    return apply()
  }

  restoreItems(playlistId: number, items: PlaylistRestoreItem[]): number {
    this.requirePlaylist(playlistId)
    if (items.length === 0) return 0
    const now = Date.now()
    const apply = this.database.transaction(() => {
      const insert = this.database.prepare(
        `INSERT INTO playlist_items (playlist_id, track_id, sort_order, added_at)
         SELECT ?, id, ?, ? FROM tracks WHERE id = ?`
      )
      let restored = 0
      for (const item of [...items].sort((a, b) => a.sortOrder - b.sortOrder)) {
        const result = insert.run(playlistId, item.sortOrder, item.addedAt, item.trackId)
        if (result.changes > 0) restored += 1
      }
      if (restored > 0) this.updateTimestamp(playlistId, now)
      return restored
    })
    return apply()
  }

  moveItem(playlistId: number, itemId: number, toIndex: number): void {
    this.requirePlaylist(playlistId)
    const now = Date.now()
    const apply = this.database.transaction(() => {
      const rows = this.database
        .prepare(
          `SELECT id FROM playlist_items
           WHERE playlist_id = ?
           ORDER BY sort_order ASC, id ASC`
        )
        .all(playlistId) as Array<{ id: number }>
      const fromIndex = rows.findIndex((row) => row.id === itemId)
      if (fromIndex < 0) {
        throw new Error(`Playlist item not found: ${itemId}`)
      }
      const [moved] = rows.splice(fromIndex, 1)
      if (!moved) return
      const target = Math.min(Math.max(0, Math.floor(toIndex)), rows.length)
      rows.splice(target, 0, moved)
      const update = this.database.prepare(
        'UPDATE playlist_items SET sort_order = ? WHERE id = ? AND playlist_id = ?'
      )
      rows.forEach((row, index) => update.run(index, row.id, playlistId))
      this.updateTimestamp(playlistId, now)
    })
    apply()
  }

  setItemOrder(playlistId: number, orders: PlaylistItemOrder[]): void {
    this.requirePlaylist(playlistId)
    if (orders.length === 0) return
    const now = Date.now()
    const apply = this.database.transaction(() => {
      const statement = this.database.prepare(
        'UPDATE playlist_items SET sort_order = ? WHERE id = ? AND playlist_id = ?'
      )
      for (const order of orders) {
        statement.run(order.sortOrder, order.itemId, playlistId)
      }
      this.updateTimestamp(playlistId, now)
    })
    apply()
  }
}
