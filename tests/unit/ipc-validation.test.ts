import { describe, expect, it } from 'vitest'
import {
  isRecord,
  parseDeviceId,
  parseDirectoryList,
  parseFiniteNumber,
  parseGroupView,
  parseIdList,
  parseImportPaths,
  parseNonNegativeInteger,
  parsePlaybackMode,
  parsePlaylistId,
  parsePlaylistItemOrders,
  parsePlaylistName,
  parsePlaylistQuery,
  parsePlaylistRestoreItems,
  parsePlaylistTrackQuery,
  parsePositiveInteger,
  parseQueuePlacement,
  parseSearch,
  parseTrackFilter,
  parseTrackId,
  parseTrackQuery
} from '../../src/main/ipc/validation'

describe('IPC record and group validation', () => {
  it('recognises only plain objects as records', () => {
    expect(isRecord({})).toBe(true)
    expect(isRecord([])).toBe(false)
    expect(isRecord(null)).toBe(false)
    expect(isRecord('x')).toBe(false)
  })

  it('validates library group views', () => {
    expect(parseGroupView('albums')).toBe('albums')
    expect(parseGroupView('folders')).toBe('folders')
    expect(() => parseGroupView('episodes')).toThrow('Invalid library view')
    expect(() => parseGroupView(12)).toThrow('Invalid library view')
  })

  it('normalises and truncates searches', () => {
    expect(parseSearch(undefined)).toBe('')
    expect(parseSearch(null)).toBe('')
    expect(parseSearch('  hello  ')).toBe('  hello  ')
    expect(parseSearch('x'.repeat(600))).toHaveLength(500)
    expect(() => parseSearch(42)).toThrow('Invalid search query')
  })
})

describe('IPC path list validation', () => {
  it('accepts and truncates directory lists', () => {
    expect(parseDirectoryList(['/music'])).toEqual(['/music'])
    expect(parseDirectoryList(Array.from({ length: 150 }, (_, i) => `/m${i}`))).toHaveLength(100)
    expect(() => parseDirectoryList('nope')).toThrow('Invalid directory list')
    expect(() => parseDirectoryList([1])).toThrow('Invalid directory list')
  })

  it('accepts and truncates import path lists', () => {
    expect(parseImportPaths(['/music/a.mp3'])).toEqual(['/music/a.mp3'])
    expect(parseImportPaths(Array.from({ length: 1200 }, (_, i) => `/m${i}`))).toHaveLength(1000)
    expect(() => parseImportPaths({})).toThrow('Invalid import path list')
    expect(() => parseImportPaths([null])).toThrow('Invalid import path list')
  })

  it('rejects empty, NUL-containing and overlong paths', () => {
    const overlong = `/${'a'.repeat(4096)}`
    for (const badPath of ['', 'music\0.mp3', overlong]) {
      expect(() => parseDirectoryList([badPath])).toThrow('Invalid directory list')
      expect(() => parseImportPaths([badPath])).toThrow('Invalid import path list')
    }
    expect(parseDirectoryList([`/${'a'.repeat(4095)}`])).toHaveLength(1)
  })
})

describe('IPC track filter and id validation', () => {
  it('builds a track filter with optional fields', () => {
    expect(parseTrackFilter({})).toEqual({})
    expect(
      parseTrackFilter({
        album: 'A',
        artist: 'B',
        albumArtist: 'C',
        genre: 'D',
        year: 2001,
        directoryId: 0
      })
    ).toEqual({
      album: 'A',
      artist: 'B',
      albumArtist: 'C',
      genre: 'D',
      year: 2001,
      directoryId: 0
    })
    expect(parseTrackFilter({ year: null })).toEqual({ year: null })
  })

  it('rejects malformed track filters', () => {
    expect(() => parseTrackFilter(null)).toThrow('Invalid track filter')
    expect(() => parseTrackFilter({ album: 1 })).toThrow('Invalid album filter')
    expect(() => parseTrackFilter({ year: '2001' })).toThrow('Invalid year filter')
    expect(() => parseTrackFilter({ year: Number.NaN })).toThrow('Invalid year filter')
    expect(() => parseTrackFilter({ directoryId: -1 })).toThrow('Invalid directory filter')
    expect(() => parseTrackFilter({ directoryId: 1.5 })).toThrow('Invalid directory filter')
  })

  it('requires positive integer ids', () => {
    expect(parseTrackId(1)).toBe(1)
    expect(() => parseTrackId(0)).toThrow('Invalid track id')
    expect(() => parseTrackId('1')).toThrow('Invalid track id')
    expect(parsePositiveInteger(7, 'item')).toBe(7)
    expect(() => parsePositiveInteger(-2, 'item')).toThrow('Invalid item')
    expect(parsePlaylistId(3)).toBe(3)
    expect(() => parsePlaylistId(0)).toThrow('Invalid playlist id')
    expect(parseNonNegativeInteger(0, 'index')).toBe(0)
    expect(() => parseNonNegativeInteger(-1, 'index')).toThrow('Invalid index')
  })

  it('validates playlist names and id lists', () => {
    expect(parsePlaylistName('  夜读  ')).toBe('夜读')
    expect(() => parsePlaylistName('  ')).toThrow('Invalid playlist name')
    expect(() => parsePlaylistName('x'.repeat(121))).toThrow('Invalid playlist name')
    expect(() => parsePlaylistName(5)).toThrow('Invalid playlist name')
    expect(parseIdList([1, 2], 'tracks')).toEqual([1, 2])
    expect(parseIdList([], 'tracks')).toEqual([])
    expect(() => parseIdList('nope', 'tracks')).toThrow('Invalid tracks')
    expect(() => parseIdList([1, 2], 'tracks', 1)).toThrow('Invalid tracks')
    expect(() => parseIdList([0], 'tracks')).toThrow('Invalid tracks')
  })
})

describe('IPC playlist and queue validation', () => {
  it('parses a playlist query with every field', () => {
    expect(parsePlaylistQuery({ playlistId: 4 })).toEqual({ playlistId: 4 })
    expect(
      parsePlaylistQuery({
        playlistId: 4,
        search: 'x'.repeat(600),
        sortBy: 'manual',
        sortDirection: 'desc',
        limit: 100000,
        offset: 10
      })
    ).toEqual({
      playlistId: 4,
      search: 'x'.repeat(500),
      sortBy: 'manual',
      sortDirection: 'desc',
      limit: 100000,
      offset: 10
    })
  })

  it('rejects malformed playlist queries', () => {
    expect(() => parsePlaylistQuery(null)).toThrow('Invalid playlist query')
    expect(() => parsePlaylistQuery({})).toThrow('Invalid playlist id')
    expect(() => parsePlaylistQuery({ playlistId: 1, search: 4 })).toThrow('Invalid search query')
    expect(() => parsePlaylistQuery({ playlistId: 1, sortBy: 'nope' })).toThrow(
      'Invalid playlist sort field'
    )
    expect(() => parsePlaylistQuery({ playlistId: 1, sortDirection: 'up' })).toThrow(
      'Invalid sort direction'
    )
    expect(() => parsePlaylistQuery({ playlistId: 1, limit: 100001 })).toThrow('Invalid limit')
    expect(() => parsePlaylistQuery({ playlistId: 1, limit: 0 })).toThrow('Invalid limit')
    expect(() => parsePlaylistQuery({ playlistId: 1, offset: -1 })).toThrow('Invalid offset')
  })

  it('validates queue placement', () => {
    expect(parseQueuePlacement('next')).toBe('next')
    expect(parseQueuePlacement('end')).toBe('end')
    expect(() => parseQueuePlacement('middle')).toThrow('Invalid queue placement')
  })

  it('parses playlist playback queries and item orders', () => {
    expect(parsePlaylistTrackQuery({})).toEqual({})
    expect(
      parsePlaylistTrackQuery({
        search: 'hello',
        sortBy: 'artist',
        sortDirection: 'asc'
      })
    ).toEqual({ search: 'hello', sortBy: 'artist', sortDirection: 'asc' })
    expect(() => parsePlaylistTrackQuery('x')).toThrow('Invalid playlist query')
    expect(() => parsePlaylistTrackQuery({ sortBy: 'bad' })).toThrow('Invalid playlist sort field')
    expect(() => parsePlaylistTrackQuery({ search: 1 })).toThrow('Invalid search query')
    expect(() => parsePlaylistTrackQuery({ sortDirection: 'up' })).toThrow('Invalid sort direction')

    expect(parsePlaylistItemOrders([{ itemId: 1, sortOrder: 2 }])).toEqual([
      { itemId: 1, sortOrder: 2 }
    ])
    expect(() => parsePlaylistItemOrders(null)).toThrow('Invalid playlist item order')
    expect(() => parsePlaylistItemOrders([null])).toThrow('Invalid playlist item order')
    expect(() => parsePlaylistItemOrders([{ itemId: 0, sortOrder: 0 }])).toThrow(
      'Invalid playlist item id'
    )
    expect(() => parsePlaylistItemOrders([{ itemId: 1, sortOrder: -1 }])).toThrow(
      'Invalid playlist sort order'
    )
  })

  it('parses playlist restore items and rejects malformed entries', () => {
    expect(parsePlaylistRestoreItems([{ trackId: 1, sortOrder: 0, addedAt: 123.4 }])).toEqual([
      { trackId: 1, sortOrder: 0, addedAt: 123.4 }
    ])
    expect(() => parsePlaylistRestoreItems('x')).toThrow('Invalid playlist restore items')
    expect(() => parsePlaylistRestoreItems([null])).toThrow('Invalid playlist restore items')
    expect(() =>
      parsePlaylistRestoreItems([{ trackId: 1, sortOrder: 0, addedAt: Number.NaN }])
    ).toThrow('Invalid playlist restore items')
    expect(() => parsePlaylistRestoreItems([{ trackId: 1, sortOrder: -1, addedAt: 1 }])).toThrow(
      'Invalid playlist restore items'
    )
  })
})

describe('IPC playback and track validation', () => {
  it('validates playback modes and device ids', () => {
    expect(parsePlaybackMode('shuffle')).toBe('shuffle')
    expect(() => parsePlaybackMode('loop')).toThrow('Invalid playback mode')
    expect(parseDeviceId(null)).toBeNull()
    expect(parseDeviceId('  device-1 ')).toBe('device-1')
    expect(() => parseDeviceId('  ')).toThrow('Invalid output device id')
    expect(() => parseDeviceId(1)).toThrow('Invalid output device id')
  })

  it('validates finite numbers', () => {
    expect(parseFiniteNumber(0, 'seek position')).toBe(0)
    expect(parseFiniteNumber(1.5, 'seek position')).toBe(1.5)
    expect(() => parseFiniteNumber(Number.NaN, 'seek position')).toThrow('Invalid seek position')
    expect(() => parseFiniteNumber('1', 'seek position')).toThrow('Invalid seek position')
  })

  it('parses track queries with limits and filters', () => {
    expect(parseTrackQuery({})).toEqual({})
    expect(
      parseTrackQuery({
        search: 'song',
        filter: { album: 'A', year: 2020, directoryId: 2 },
        sortBy: 'title',
        sortDirection: 'desc',
        limit: 5000,
        offset: 0
      })
    ).toEqual({
      search: 'song',
      filter: { album: 'A', year: 2020, directoryId: 2 },
      sortBy: 'title',
      sortDirection: 'desc',
      limit: 5000,
      offset: 0
    })
  })

  it('rejects malformed track queries', () => {
    expect(() => parseTrackQuery(null)).toThrow('Invalid track query')
    expect(() => parseTrackQuery({ search: 3 })).toThrow('Invalid search query')
    expect(() => parseTrackQuery({ filter: 'bad' })).toThrow('Invalid track filter')
    expect(() => parseTrackQuery({ sortBy: 'nope' })).toThrow('Invalid sort field')
    expect(() => parseTrackQuery({ sortDirection: 'up' })).toThrow('Invalid sort direction')
    expect(() => parseTrackQuery({ limit: 0 })).toThrow('Invalid limit')
    expect(() => parseTrackQuery({ limit: 5001 })).toThrow('Invalid limit')
    expect(() => parseTrackQuery({ offset: -1 })).toThrow('Invalid offset')
  })
})
