import type { Stats } from 'node:fs'
import { basename, extname } from 'node:path'
import { pinyin } from 'pinyin-pro'
import type { ScannedTrack } from './scanner-types'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function buildPinyinFields(...values: string[]): {
  pinyin: string
  initials: string
  searchTerms: string
} {
  const source = values.filter(Boolean).join(' ')
  if (!source) return { pinyin: '', initials: '', searchTerms: '' }

  const fullParts = pinyin(source, {
    toneType: 'none',
    type: 'array',
    nonZh: 'consecutive'
  })
  const initialParts = pinyin(source, {
    pattern: 'first',
    toneType: 'none',
    type: 'array',
    nonZh: 'consecutive'
  })

  const fullSpaced = fullParts.join(' ').toLocaleLowerCase()
  const initialsSpaced = initialParts.join(' ').toLocaleLowerCase()
  const fullCompact = fullParts.join('').toLocaleLowerCase()
  const initialsCompact = initialParts.join('').toLocaleLowerCase()

  return {
    pinyin: fullCompact,
    initials: initialsCompact,
    searchTerms: [fullSpaced, fullCompact, initialsSpaced, initialsCompact].join(' ')
  }
}

export async function parseTrackMetadata(
  directoryId: number,
  filePath: string,
  stat: Stats
): Promise<ScannedTrack> {
  const { parseFile } = await import('music-metadata')
  const parsed = await parseFile(filePath, { duration: true, skipCovers: true })
  const common = parsed.common
  const format = parsed.format

  const filename = basename(filePath)
  const fallbackTitle = filename.slice(0, filename.length - extname(filename).length)
  const title = text(common.title) || fallbackTitle
  const artist = text(common.artist) || text(common.albumArtist)
  const album = text(common.album)
  const albumArtist = text(common.albumArtist) || artist
  const genre = common.genres?.filter(Boolean).join(' / ') ?? ''
  const extension = extname(filePath).slice(1).toLocaleUpperCase()
  const formatLabel = extension || (format.codec ? format.codec.toLocaleUpperCase() : '')
  const {
    pinyin: pinyinText,
    initials,
    searchTerms
  } = buildPinyinFields(title, artist, album, albumArtist, filename)
  const searchText = [title, artist, album, albumArtist, filename, searchTerms]
    .join(' ')
    .toLocaleLowerCase()

  return {
    directoryId,
    path: filePath,
    filename,
    title,
    artist,
    album,
    albumArtist,
    genre,
    year: numberOrNull(common.year),
    trackNo: numberOrNull(common.trackNumber),
    discNo: numberOrNull(common.discNumber),
    durationMs: Math.round((numberOrNull(format.duration) ?? 0) * 1000),
    format: formatLabel,
    sampleRate: numberOrNull(format.sampleRate),
    bitDepth: numberOrNull(format.bitsPerSample),
    channels: numberOrNull(format.numberOfChannels),
    bitrate: numberOrNull(format.bitrate),
    fileSize: stat.size,
    mtimeMs: stat.mtimeMs,
    searchText,
    pinyin: pinyinText,
    pinyinInitials: initials
  }
}
