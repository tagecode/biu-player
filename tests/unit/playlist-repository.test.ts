import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DatabaseService } from '../../src/main/services/database'
import { LibraryRepository } from '../../src/main/services/library-repository'
import { PlaylistRepository } from '../../src/main/services/playlist-repository'
import { PlaylistService } from '../../src/main/services/playlist-service'
import type { ScannedTrack } from '../../src/main/services/scanner-types'

let service: DatabaseService
let repository: PlaylistRepository
let playlists: PlaylistService
let nightId: number
let qiliId: number
let loveId: number

function makeTrack(
  path: string,
  directoryId: number,
  overrides: Partial<ScannedTrack> = {}
): ScannedTrack {
  const filename = path.split('/').pop() ?? path
  const title = overrides.title ?? filename.replace(/\.[^.]+$/, '')
  return {
    directoryId,
    path,
    filename,
    title,
    artist: '',
    album: '',
    albumArtist: '',
    genre: '',
    year: null,
    trackNo: null,
    discNo: null,
    durationMs: 180_000,
    format: 'MP3',
    sampleRate: 44_100,
    bitDepth: 16,
    channels: 2,
    bitrate: 128_000,
    fileSize: 4_000_000,
    mtimeMs: 1_700_000_000_000,
    searchText: title.toLocaleLowerCase(),
    pinyin: '',
    pinyinInitials: '',
    ...overrides
  }
}

beforeEach(() => {
  service = new DatabaseService(':memory:')
  repository = new PlaylistRepository(service.getDb())
  playlists = new PlaylistService(repository)

  const library = new LibraryRepository(service.getDb())
  const directoryId = library.addDirectory('/music').id
  library.upsertTracks([
    makeTrack('/music/a/night.mp3', directoryId, {
      title: '夜曲',
      artist: '周杰伦',
      album: '十一月的萧邦',
      year: 2005,
      durationMs: 231_000,
      searchText: '夜曲 周杰伦 十一月的萧邦 ye qu zhou jie lun yequ zhoujielun yq zjl'
    }),
    makeTrack('/music/a/qilixiang.flac', directoryId, {
      title: '七里香',
      artist: '周杰伦',
      album: '七里香',
      year: 2004,
      durationMs: 299_000,
      format: 'FLAC',
      searchText: '七里香 周杰伦 qi li xiang zhou jie lun qilixiang zhoujielun qlx zjl'
    }),
    makeTrack('/music/a/100% Love.mp3', directoryId, {
      title: '100% Love',
      artist: 'Test Artist',
      album: 'Symbols',
      year: 2020,
      durationMs: 3_000,
      searchText: '100% love test artist symbols'
    })
  ])

  const rows = service.getDb().prepare('SELECT id, title FROM tracks ORDER BY id').all() as Array<{
    id: number
    title: string
  }>
  nightId = rows.find((row) => row.title === '夜曲')!.id
  qiliId = rows.find((row) => row.title === '七里香')!.id
  loveId = rows.find((row) => row.title === '100% Love')!.id
})

afterEach(() => {
  service.close()
})

describe('PlaylistRepository CRUD', () => {
  it('creates, renames, copies, removes and reorders playlists while preserving source tracks', () => {
    const first = playlists.create('通勤')
    const second = playlists.create('睡前')
    playlists.addTrackIds(first.id, [nightId, qiliId])
    const copied = playlists.duplicate(first.id, '通勤 副本')

    expect(playlists.list().map((item) => item.name)).toEqual(['通勤', '睡前', '通勤 副本'])
    expect(copied.trackCount).toBe(2)
    expect(repository.getTrackIds(copied.id)).toEqual([nightId, qiliId])

    const renamed = playlists.rename(second.id, '深夜')
    expect(renamed.name).toBe('深夜')

    const reordered = playlists.reorder([copied.id, first.id, second.id])
    expect(reordered.map((item) => item.name)).toEqual(['通勤 副本', '通勤', '深夜'])

    playlists.remove(second.id)
    expect(playlists.list().map((item) => item.name)).toEqual(['通勤 副本', '通勤'])
    expect(service.getDb().prepare('SELECT COUNT(*) AS count FROM tracks').get()).toEqual({
      count: 3
    })
  })

  it('rejects blank and overly long names', () => {
    expect(() => playlists.create('   ')).toThrow('Playlist name is required')
    expect(() => playlists.create('x'.repeat(121))).toThrow('Playlist name is too long')
    const playlist = playlists.create('有效列表')
    expect(() => playlists.rename(playlist.id, '')).toThrow('Playlist name is required')
  })
})

describe('PlaylistRepository tracks', () => {
  it('adds tracks without duplicates and reports missing ids', () => {
    const playlist = playlists.create('收藏')
    expect(playlists.addTrackIds(playlist.id, [nightId, nightId, qiliId, 999_999])).toEqual({
      added: 2,
      duplicates: 1,
      missing: 1
    })
    expect(playlists.addTrackIds(playlist.id, [nightId, qiliId])).toEqual({
      added: 0,
      duplicates: 2,
      missing: 0
    })
    expect(playlists.list()[0].trackCount).toBe(2)
  })

  it('supports manual reorder, sorting, search, pagination and track ids', () => {
    const playlist = playlists.create('排序')
    playlists.addTrackIds(playlist.id, [nightId, qiliId, loveId])
    const initial = repository.getItems({ playlistId: playlist.id })
    expect(initial.items.map((item) => item.track.title)).toEqual(['夜曲', '七里香', '100% Love'])

    const reversed = [...initial.items].reverse().map((item, index) => ({
      itemId: item.itemId,
      sortOrder: index
    }))
    playlists.setItemOrder(playlist.id, reversed)
    expect(
      repository.getItems({ playlistId: playlist.id }).items.map((i) => i.track.title)
    ).toEqual(['100% Love', '七里香', '夜曲'])

    expect(
      repository
        .getItems({ playlistId: playlist.id, sortBy: 'title', sortDirection: 'asc' })
        .items.map((item) => item.track.title)
    ).toEqual(['100% Love', '七里香', '夜曲'])
    expect(
      repository
        .getItems({ playlistId: playlist.id, sortBy: 'durationMs', sortDirection: 'desc' })
        .items.map((item) => item.track.title)
    ).toEqual(['七里香', '夜曲', '100% Love'])
    expect(
      repository
        .getItems({ playlistId: playlist.id, sortBy: 'year', sortDirection: 'asc' })
        .items.map((item) => item.track.year)
    ).toEqual([2004, 2005, 2020])
    expect(
      repository
        .getItems({ playlistId: playlist.id, sortBy: 'path', sortDirection: 'asc' })
        .items.map((item) => item.track.title)
    ).toEqual(['100% Love', '夜曲', '七里香'])

    expect(repository.getItems({ playlistId: playlist.id, search: '周杰伦' }).total).toBe(2)
    expect(
      repository.getItems({ playlistId: playlist.id, search: 'yequ' }).items[0].track.title
    ).toBe('夜曲')
    expect(
      repository.getItems({ playlistId: playlist.id, search: '周杰伦', limit: 1, offset: 1 }).total
    ).toBe(2)
    expect(
      repository
        .getItems({ playlistId: playlist.id, limit: 2, offset: 1 })
        .items.map((item) => item.track.title)
    ).toEqual(['七里香', '夜曲'])
    expect(repository.getTrackIds(playlist.id, { sortBy: 'durationMs' })).toEqual([
      loveId,
      nightId,
      qiliId
    ])
    expect(repository.getItems({ playlistId: playlist.id }).sortBy).toBe('manual')
  })

  it('moves an item by index and keeps the manual order stable', () => {
    const playlist = playlists.create('拖动')
    playlists.addTrackIds(playlist.id, [nightId, qiliId, loveId])
    const items = repository.getItems({ playlistId: playlist.id }).items
    playlists.moveItem(playlist.id, items[2].itemId, 0)
    expect(
      repository.getItems({ playlistId: playlist.id }).items.map((item) => item.track.title)
    ).toEqual(['100% Love', '夜曲', '七里香'])
    playlists.moveItem(playlist.id, items[0].itemId, 99)
    expect(
      repository.getItems({ playlistId: playlist.id }).items.map((item) => item.track.title)
    ).toEqual(['100% Love', '七里香', '夜曲'])
  })

  it('removes items and restores the exact manual order for undo', () => {
    const playlist = playlists.create('撤销')
    playlists.addTrackIds(playlist.id, [nightId, qiliId, loveId])
    const items = repository.getItems({ playlistId: playlist.id }).items

    const removed = playlists.removeItems(playlist.id, [items[1].itemId, items[2].itemId])
    expect(removed.map((item) => item.trackId).sort()).toEqual([qiliId, loveId].sort())
    expect(playlists.list()[0].trackCount).toBe(1)
    expect(
      repository.getItems({ playlistId: playlist.id }).items.map((item) => item.track.title)
    ).toEqual(['夜曲'])

    expect(playlists.restoreItems(playlist.id, removed)).toBe(2)
    expect(playlists.list()[0].trackCount).toBe(3)
    expect(
      repository.getItems({ playlistId: playlist.id }).items.map((item) => item.track.title)
    ).toEqual(['夜曲', '七里香', '100% Love'])
  })

  it('emits change notifications only for mutating service calls', () => {
    let changes = 0
    const unsubscribe = playlists.onChanged(() => {
      changes += 1
    })
    const playlist = playlists.create('通知')
    playlists.list()
    playlists.getItems({ playlistId: playlist.id })
    playlists.addTrackIds(playlist.id, [nightId])
    playlists.addTrackIds(playlist.id, [nightId])
    playlists.rename(playlist.id, '通知 2')
    playlists.remove(playlist.id)
    unsubscribe()
    expect(changes).toBe(4)
  })
})
