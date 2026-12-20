import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DatabaseService } from '../../src/main/services/database'
import { LibraryRepository } from '../../src/main/services/library-repository'
import type { ScannedTrack } from '../../src/main/services/scanner-types'

let service: DatabaseService
let repository: LibraryRepository
let directoryA: number
let directoryB: number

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
  repository = new LibraryRepository(service.getDb())
  directoryA = repository.addDirectory('/music/a').id
  directoryB = repository.addDirectory('/music/b').id
  repository.upsertTracks([
    makeTrack('/music/a/night.mp3', directoryA, {
      title: '夜曲',
      artist: '周杰伦',
      album: '十一月的萧邦',
      albumArtist: '周杰伦',
      genre: 'Pop',
      year: 2005,
      trackNo: 1,
      durationMs: 231_000,
      searchText: '夜曲 周杰伦 十一月的萧邦 ye qu zhou jie lun yequ zhoujielun yq zjl'
    }),
    makeTrack('/music/a/qilixiang.flac', directoryA, {
      title: '七里香',
      artist: '周杰伦',
      album: '七里香',
      albumArtist: '周杰伦',
      genre: 'Pop',
      year: 2004,
      durationMs: 299_000,
      format: 'FLAC',
      searchText: '七里香 周杰伦 qi li xiang zhou jie lun qilixiang zhoujielun qlx zjl'
    }),
    makeTrack('/music/b/night.jpg.m4a', directoryB, {
      title: '夜に駆ける',
      artist: 'YOASOBI',
      album: 'THE BOOK',
      albumArtist: 'YOASOBI',
      genre: 'J-Pop',
      year: 2019,
      durationMs: 261_000,
      format: 'M4A',
      searchText: '夜に駆ける yoasobi the book ye ni qu ke ru yoasobi yq'
    }),
    makeTrack('/music/b/100%.mp3', directoryB, {
      title: '100% Love',
      artist: 'Test Artist',
      album: 'Symbols',
      albumArtist: 'Test Artist',
      genre: 'Test',
      year: 2020,
      searchText: '100% love test artist symbols'
    })
  ])
})

afterEach(() => {
  service.close()
})

describe('LibraryRepository queries', () => {
  it('searches Chinese, pinyin and initials across search_text', () => {
    expect(repository.queryTracks({ search: '夜' }).total).toBe(2)
    expect(repository.queryTracks({ search: '周杰伦' }).total).toBe(2)
    expect(repository.queryTracks({ search: 'yequ' }).items.map((t) => t.title)).toEqual(['夜曲'])
    expect(repository.queryTracks({ search: 'zhoujielun' }).total).toBe(2)
    expect(repository.queryTracks({ search: 'zjl' }).total).toBe(2)
    expect(repository.queryTracks({ search: 'yoasobi' }).total).toBe(1)
  })

  it('treats LIKE wildcard characters literally', () => {
    expect(repository.queryTracks({ search: '%' }).items.map((t) => t.title)).toEqual(['100% Love'])
    expect(repository.queryTracks({ search: '_' }).total).toBe(0)
  })

  it('applies filters and pagination with the full total', () => {
    const result = repository.queryTracks({
      filter: { artist: '周杰伦' },
      sortBy: 'year',
      sortDirection: 'desc',
      limit: 1,
      offset: 0
    })
    expect(result.total).toBe(2)
    expect(result.items.map((t) => t.title)).toEqual(['夜曲'])
    expect(result.limit).toBe(1)
    expect(result.offset).toBe(0)

    const second = repository.queryTracks({
      filter: { artist: '周杰伦' },
      sortBy: 'year',
      sortDirection: 'desc',
      limit: 1,
      offset: 1
    })
    expect(second.items.map((t) => t.title)).toEqual(['七里香'])

    expect(repository.queryTracks({ filter: { year: null } }).items.map((t) => t.title)).toEqual([])
    expect(repository.queryTracks({ filter: { year: 2019 } }).items[0].title).toBe('夜に駆ける')
    expect(repository.queryTracks({ filter: { directoryId: directoryA } }).total).toBe(2)
    expect(repository.queryTracks({ filter: { album: 'THE BOOK', artist: 'YOASOBI' } }).total).toBe(
      1
    )
  })

  it('returns ids and tracks in the requested order', () => {
    const ids = repository.getTrackIds({
      filter: { artist: '周杰伦' },
      sortBy: 'title',
      sortDirection: 'asc'
    })
    expect(ids).toHaveLength(2)
    expect(repository.getTracksByIds([...ids].reverse()).map((t) => t.id)).toEqual(
      [...ids].reverse()
    )
  })

  it('marks missing tracks without losing them from queries', () => {
    repository.markMissing(['/music/a/night.mp3'])
    expect(repository.getSummary()).toMatchObject({ tracks: 3, missing: 1, directories: 2 })
    expect(repository.queryTracks({ search: '夜曲' }).items[0].missing).toBe(true)
    expect(repository.getDirectories().find((d) => d.id === directoryA)?.trackCount).toBe(1)
    expect(
      repository.getTrackIndex(directoryA).find((t) => t.path.endsWith('night.mp3'))?.missing
    ).toBe(true)

    repository.markPresent(['/music/a/night.mp3'])
    expect(repository.getSummary()).toMatchObject({ tracks: 4, missing: 0 })
  })

  it('builds album, artist, genre, year and folder groups', () => {
    const albums = repository.getGroups('albums')
    expect(albums.find((g) => g.label === '七里香')).toMatchObject({
      count: 1,
      filter: { album: '七里香', artist: '周杰伦' }
    })
    expect(repository.getGroups('artists').find((g) => g.label === '周杰伦')?.count).toBe(2)
    expect(repository.getGroups('genres').find((g) => g.label === 'J-Pop')?.count).toBe(1)
    expect(repository.getGroups('years').find((g) => g.filter.year === 2005)?.count).toBe(1)
    expect(repository.getGroups('folders').map((g) => g.label)).toEqual(['a', 'b'])
    expect(repository.getGroups('albums', 'book').map((g) => g.label)).toEqual(['THE BOOK'])
  })

  it('updates existing tracks and removes a directory with its tracks', () => {
    const before = repository.queryTracks({ search: '夜曲' }).items[0]
    repository.upsertTracks([
      makeTrack('/music/a/night.mp3', directoryA, {
        title: '夜曲（Live）',
        artist: '周杰伦',
        mtimeMs: 1_700_000_000_500,
        searchText: '夜曲（live） 周杰伦 yequ'
      })
    ])
    const after = repository.queryTracks({ search: 'live' }).items[0]
    expect(after.id).toBe(before.id)
    expect(after.title).toBe('夜曲（Live）')

    repository.removeDirectory(directoryB)
    expect(repository.getSummary()).toMatchObject({ tracks: 2, directories: 1 })
    expect(repository.queryTracks({}).total).toBe(2)
  })
})
