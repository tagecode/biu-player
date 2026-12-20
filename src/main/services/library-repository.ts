import type Database from 'better-sqlite3'
import type { Track } from '@shared/types'
import type {
  LibraryDirectory,
  LibraryGroup,
  LibraryGroupView,
  LibrarySummary,
  TrackFilter,
  TrackListResult,
  TrackQuery,
  TrackSortField
} from '@shared/library'
import type { ScannedTrack } from './scanner-types'

interface DirectoryRow {
  id: number
  path: string
  added_at: number
  last_scanned_at: number | null
  track_count: number
}

interface TrackRow {
  id: number
  path: string
  directory_id: number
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
  updated_at: number
  missing: number
  search_text: string
  pinyin: string
  pinyin_initials: string
}

interface KnownTrackRow {
  path: string
  mtime_ms: number
  file_size: number
  missing: number
}

export interface KnownTrack {
  path: string
  mtime_ms: number
  file_size: number
  missing: boolean
}

const TRACK_COLUMNS = `
  id, path, directory_id, filename, title, artist, album, album_artist, genre, year,
  track_no, disc_no, duration_ms, format, sample_rate, bit_depth, channels, bitrate,
  file_size, mtime_ms, added_at, updated_at, missing, search_text, pinyin, pinyin_initials
`

const SORT_COLUMNS: Record<TrackSortField, string> = {
  title: "COALESCE(t.title, '') COLLATE NOCASE",
  artist: "COALESCE(t.artist, '') COLLATE NOCASE",
  album: "COALESCE(t.album, '') COLLATE NOCASE",
  albumArtist: "COALESCE(t.album_artist, '') COLLATE NOCASE",
  year: 'COALESCE(t.year, 0)',
  durationMs: 't.duration_ms',
  addedAt: 't.added_at',
  filename: "COALESCE(t.filename, '') COLLATE NOCASE",
  format: "COALESCE(t.format, '') COLLATE NOCASE"
}

function mapTrack(row: TrackRow): Track {
  return {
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
}

function mapDirectory(row: DirectoryRow): LibraryDirectory {
  return {
    id: row.id,
    path: row.path,
    addedAt: row.added_at,
    lastScannedAt: row.last_scanned_at,
    trackCount: row.track_count
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

function likePattern(value: string): string {
  return `%${escapeLike(value)}%`
}

export class LibraryRepository {
  constructor(private readonly database: Database.Database) {}

  getDirectories(): LibraryDirectory[] {
    const rows = this.database
      .prepare(
        `SELECT d.id, d.path, d.added_at, d.last_scanned_at,
          COUNT(CASE WHEN t.missing = 0 THEN 1 END) AS track_count
         FROM directories d
         LEFT JOIN tracks t ON t.directory_id = d.id
         GROUP BY d.id
         ORDER BY d.path COLLATE NOCASE`
      )
      .all() as DirectoryRow[]
    return rows.map(mapDirectory)
  }

  addDirectory(path: string): LibraryDirectory {
    const now = Date.now()
    this.database
      .prepare(
        'INSERT INTO directories (path, added_at) VALUES (?, ?) ON CONFLICT(path) DO NOTHING'
      )
      .run(path, now)
    const row = this.database
      .prepare(
        `SELECT d.id, d.path, d.added_at, d.last_scanned_at,
          COUNT(CASE WHEN t.missing = 0 THEN 1 END) AS track_count
         FROM directories d
         LEFT JOIN tracks t ON t.directory_id = d.id
         WHERE d.path = ?
         GROUP BY d.id`
      )
      .get(path) as DirectoryRow | undefined
    if (!row) {
      throw new Error(`Failed to add library directory: ${path}`)
    }
    return mapDirectory(row)
  }

  removeDirectory(id: number): void {
    this.database.prepare('DELETE FROM directories WHERE id = ?').run(id)
  }

  getTrackIndex(directoryId: number): KnownTrack[] {
    const rows = this.database
      .prepare('SELECT path, mtime_ms, file_size, missing FROM tracks WHERE directory_id = ?')
      .all(directoryId) as KnownTrackRow[]
    return rows.map((row) => ({ ...row, missing: Boolean(row.missing) }))
  }

  upsertTracks(tracks: ScannedTrack[]): void {
    if (tracks.length === 0) return
    const now = Date.now()
    const statement = this.database.prepare(
      `INSERT INTO tracks (
        path, directory_id, filename, title, artist, album, album_artist, genre, year,
        track_no, disc_no, duration_ms, format, sample_rate, bit_depth, channels, bitrate,
        file_size, mtime_ms, added_at, updated_at, missing, search_text, pinyin, pinyin_initials
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET
        directory_id = excluded.directory_id,
        filename = excluded.filename,
        title = excluded.title,
        artist = excluded.artist,
        album = excluded.album,
        album_artist = excluded.album_artist,
        genre = excluded.genre,
        year = excluded.year,
        track_no = excluded.track_no,
        disc_no = excluded.disc_no,
        duration_ms = excluded.duration_ms,
        format = excluded.format,
        sample_rate = excluded.sample_rate,
        bit_depth = excluded.bit_depth,
        channels = excluded.channels,
        bitrate = excluded.bitrate,
        file_size = excluded.file_size,
        mtime_ms = excluded.mtime_ms,
        updated_at = excluded.updated_at,
        missing = 0,
        search_text = excluded.search_text,
        pinyin = excluded.pinyin,
        pinyin_initials = excluded.pinyin_initials`
    )
    const apply = this.database.transaction((items: ScannedTrack[]) => {
      for (const track of items) {
        statement.run(
          track.path,
          track.directoryId,
          track.filename,
          track.title,
          track.artist,
          track.album,
          track.albumArtist,
          track.genre,
          track.year,
          track.trackNo,
          track.discNo,
          track.durationMs,
          track.format,
          track.sampleRate,
          track.bitDepth,
          track.channels,
          track.bitrate,
          track.fileSize,
          track.mtimeMs,
          now,
          now,
          track.searchText,
          track.pinyin,
          track.pinyinInitials
        )
      }
    })
    apply(tracks)
  }

  markPresent(paths: string[]): void {
    if (paths.length === 0) return
    const now = Date.now()
    const statement = this.database.prepare(
      'UPDATE tracks SET missing = 0, updated_at = ? WHERE path = ?'
    )
    const apply = this.database.transaction((items: string[]) => {
      for (const path of items) {
        statement.run(now, path)
      }
    })
    apply(paths)
  }

  markMissing(paths: string[]): void {
    if (paths.length === 0) return
    const now = Date.now()
    const statement = this.database.prepare(
      'UPDATE tracks SET missing = 1, updated_at = ? WHERE path = ?'
    )
    const apply = this.database.transaction((items: string[]) => {
      for (const path of items) {
        statement.run(now, path)
      }
    })
    apply(paths)
  }

  updateDirectoryScan(directoryId: number, lastScannedAt: number): void {
    this.database
      .prepare('UPDATE directories SET last_scanned_at = ? WHERE id = ?')
      .run(lastScannedAt, directoryId)
  }

  getSummary(): LibrarySummary {
    const row = this.database
      .prepare(
        `SELECT
          COUNT(CASE WHEN missing = 0 THEN 1 END) AS tracks,
          COUNT(DISTINCT CASE WHEN album <> '' THEN album END) AS albums,
          COUNT(DISTINCT CASE WHEN artist <> '' THEN artist END) AS artists,
          COUNT(CASE WHEN missing = 1 THEN 1 END) AS missing
         FROM tracks`
      )
      .get() as { tracks: number; albums: number; artists: number; missing: number }
    const directories = this.database
      .prepare('SELECT COUNT(*) AS count FROM directories')
      .get() as { count: number }
    return {
      tracks: row.tracks,
      albums: row.albums,
      artists: row.artists,
      directories: directories.count,
      missing: row.missing
    }
  }

  queryTracks(query: TrackQuery): TrackListResult {
    const where: string[] = []
    const params: Array<string | number> = []
    const search = query.search?.trim()

    if (search) {
      where.push("t.search_text LIKE ? ESCAPE '\\'")
      params.push(likePattern(search.toLocaleLowerCase()))
    }

    this.appendFilter(where, params, query.filter)

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const sortColumn = SORT_COLUMNS[query.sortBy ?? 'title'] ?? SORT_COLUMNS.title
    const direction = query.sortDirection === 'desc' ? 'DESC' : 'ASC'
    const limit = Math.min(5000, Math.max(1, Math.floor(query.limit ?? 200)))
    const offset = Math.max(0, Math.floor(query.offset ?? 0))

    const rows = this.database
      .prepare(
        `SELECT ${TRACK_COLUMNS}
         FROM tracks t
         ${whereSql}
         ORDER BY ${sortColumn} ${direction}, t.id ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as TrackRow[]
    const totalRow = this.database
      .prepare(`SELECT COUNT(*) AS count FROM tracks t ${whereSql}`)
      .get(...params) as { count: number }

    return {
      items: rows.map(mapTrack),
      total: totalRow.count,
      limit,
      offset
    }
  }

  getGroups(view: LibraryGroupView, search = ''): LibraryGroup[] {
    if (view === 'folders') {
      const term = search.trim().toLocaleLowerCase()
      return this.getDirectories()
        .filter((directory) => !term || directory.path.toLocaleLowerCase().includes(term))
        .map((directory) => ({
          key: `folder:${directory.id}`,
          label: directory.path.split(/[\\/]/).filter(Boolean).pop() ?? directory.path,
          secondary: directory.path,
          count: directory.trackCount,
          filter: { directoryId: directory.id }
        }))
    }

    const term = search.trim().toLocaleLowerCase()
    const pattern = likePattern(term)
    const groups: LibraryGroup[] = []

    if (view === 'albums') {
      const rows = this.database
        .prepare(
          `SELECT album, artist, COUNT(*) AS count FROM tracks t
           WHERE t.album <> '' ${term ? "AND (t.album LIKE ? ESCAPE '\\' OR t.artist LIKE ? ESCAPE '\\' OR t.album_artist LIKE ? ESCAPE '\\')" : ''}
           GROUP BY t.album, t.artist
           ORDER BY t.album COLLATE NOCASE, t.artist COLLATE NOCASE`
        )
        .all(...(term ? [pattern, pattern, pattern] : [])) as Array<{
        album: string
        artist: string
        count: number
      }>
      return rows.map((row) => ({
        key: `album:${row.album}\u0000${row.artist}`,
        label: row.album,
        secondary: row.artist,
        count: row.count,
        filter: { album: row.album, artist: row.artist }
      }))
    }

    if (view === 'artists') {
      const rows = this.database
        .prepare(
          `SELECT artist, COUNT(*) AS count FROM tracks t
           WHERE t.artist <> '' ${term ? "AND (t.artist LIKE ? ESCAPE '\\')" : ''}
           GROUP BY t.artist
           ORDER BY t.artist COLLATE NOCASE`
        )
        .all(...(term ? [pattern] : [])) as Array<{ artist: string; count: number }>
      return rows.map((row) => ({
        key: `artist:${row.artist}`,
        label: row.artist,
        secondary: '',
        count: row.count,
        filter: { artist: row.artist }
      }))
    }

    if (view === 'album-artists') {
      const rows = this.database
        .prepare(
          `SELECT album_artist, COUNT(*) AS count FROM tracks t
           WHERE t.album_artist <> '' ${term ? "AND (t.album_artist LIKE ? ESCAPE '\\')" : ''}
           GROUP BY t.album_artist
           ORDER BY t.album_artist COLLATE NOCASE`
        )
        .all(...(term ? [pattern] : [])) as Array<{ album_artist: string; count: number }>
      return rows.map((row) => ({
        key: `album-artist:${row.album_artist}`,
        label: row.album_artist,
        secondary: '',
        count: row.count,
        filter: { albumArtist: row.album_artist }
      }))
    }

    if (view === 'genres') {
      const rows = this.database
        .prepare(
          `SELECT genre, COUNT(*) AS count FROM tracks t
           WHERE t.genre <> '' ${term ? "AND (t.genre LIKE ? ESCAPE '\\')" : ''}
           GROUP BY t.genre
           ORDER BY t.genre COLLATE NOCASE`
        )
        .all(...(term ? [pattern] : [])) as Array<{ genre: string; count: number }>
      return rows.map((row) => ({
        key: `genre:${row.genre}`,
        label: row.genre,
        secondary: '',
        count: row.count,
        filter: { genre: row.genre }
      }))
    }

    const rows = this.database
      .prepare(
        `SELECT year, COUNT(*) AS count FROM tracks t
         ${term ? "WHERE CAST(t.year AS TEXT) LIKE ? ESCAPE '\\'" : ''}
         GROUP BY t.year
         ORDER BY t.year IS NULL, t.year`
      )
      .all(...(term ? [pattern] : [])) as Array<{ year: number | null; count: number }>
    for (const row of rows) {
      groups.push({
        key: `year:${row.year ?? 'unknown'}`,
        label: row.year === null ? '未知年份' : String(row.year),
        secondary: '',
        count: row.count,
        filter: { year: row.year }
      })
    }
    return groups
  }

  getTrack(id: number): Track | null {
    const row = this.database
      .prepare(`SELECT ${TRACK_COLUMNS} FROM tracks t WHERE t.id = ?`)
      .get(id) as TrackRow | undefined
    return row ? mapTrack(row) : null
  }

  getTrackByPath(path: string): Track | null {
    const row = this.database
      .prepare(`SELECT ${TRACK_COLUMNS} FROM tracks t WHERE t.path = ?`)
      .get(path) as TrackRow | undefined
    return row ? mapTrack(row) : null
  }

  getPresentTrackIdsByDirectories(directoryIds: number[]): number[] {
    if (directoryIds.length === 0) return []
    const placeholders = directoryIds.map(() => '?').join(', ')
    const rows = this.database
      .prepare(
        `SELECT id FROM tracks
         WHERE missing = 0 AND directory_id IN (${placeholders})
         ORDER BY path COLLATE NOCASE, id`
      )
      .all(...directoryIds) as Array<{ id: number }>
    return rows.map((row) => row.id)
  }

  getTrackIds(query: TrackQuery): number[] {
    const where: string[] = []
    const params: Array<string | number> = []
    const search = query.search?.trim()
    if (search) {
      where.push("t.search_text LIKE ? ESCAPE '\\'")
      params.push(likePattern(search.toLocaleLowerCase()))
    }
    this.appendFilter(where, params, query.filter)

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const sortColumn = SORT_COLUMNS[query.sortBy ?? 'title'] ?? SORT_COLUMNS.title
    const direction = query.sortDirection === 'desc' ? 'DESC' : 'ASC'
    const rows = this.database
      .prepare(
        `SELECT t.id FROM tracks t
         ${whereSql}
         ORDER BY ${sortColumn} ${direction}, t.id ASC`
      )
      .all(...params) as Array<{ id: number }>
    return rows.map((row) => row.id)
  }

  getTracksByIds(ids: number[]): Track[] {
    if (ids.length === 0) return []
    const placeholders = ids.map(() => '?').join(', ')
    const rows = this.database
      .prepare(`SELECT ${TRACK_COLUMNS} FROM tracks t WHERE t.id IN (${placeholders})`)
      .all(...ids) as TrackRow[]
    const byId = new Map(rows.map((row) => [row.id, mapTrack(row)]))
    return ids.flatMap((id) => {
      const track = byId.get(id)
      return track ? [track] : []
    })
  }

  private appendFilter(
    where: string[],
    params: Array<string | number>,
    filter: TrackFilter | undefined
  ): void {
    if (!filter) return
    if (filter.album !== undefined) {
      where.push('t.album = ?')
      params.push(filter.album)
    }
    if (filter.artist !== undefined) {
      where.push('t.artist = ?')
      params.push(filter.artist)
    }
    if (filter.albumArtist !== undefined) {
      where.push('t.album_artist = ?')
      params.push(filter.albumArtist)
    }
    if (filter.genre !== undefined) {
      where.push('t.genre = ?')
      params.push(filter.genre)
    }
    if (filter.year !== undefined) {
      if (filter.year === null) {
        where.push('t.year IS NULL')
      } else {
        where.push('t.year = ?')
        params.push(filter.year)
      }
    }
    if (filter.directoryId !== undefined) {
      where.push('t.directory_id = ?')
      params.push(filter.directoryId)
    }
  }
}
