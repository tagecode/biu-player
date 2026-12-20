import { readFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { detect } from 'chardet'
import { parseLrc, type LyricsResult, type ParsedLyrics } from '@shared/lyrics'

export interface LyricsTrack {
  id: number
  path: string
}

export interface DecodedLyrics {
  text: string
  encoding: string
}

const EMPTY_LYRICS: ParsedLyrics = {
  metadata: {
    title: null,
    artist: null,
    album: null,
    by: null,
    offsetMs: 0
  },
  lines: []
}

function normalizeEncoding(name: string | null): string {
  if (!name) return 'utf-8'
  const normalized = name.trim().toLowerCase().replace(/_/g, '-')
  if (normalized === 'ascii' || normalized === 'us-ascii') return 'utf-8'
  if (normalized === 'utf8') return 'utf-8'
  if (normalized === 'utf-16') return 'utf-16le'
  if (normalized === 'gbk' || normalized === 'gb2312' || normalized === 'gb-2312') {
    return 'gb18030'
  }
  return normalized
}

export function decodeLyricsBuffer(buffer: Buffer): DecodedLyrics {
  let bomEncoding: string | null = null
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    bomEncoding = 'utf-8'
  } else if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    bomEncoding = 'utf-16le'
  } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    bomEncoding = 'utf-16be'
  }

  let detected: string | null
  try {
    detected = detect(buffer)
  } catch {
    detected = null
  }

  const candidates = new Set<string>()
  if (bomEncoding) candidates.add(bomEncoding)
  const normalizedDetected = normalizeEncoding(detected)
  if (normalizedDetected) candidates.add(normalizedDetected)
  candidates.add('utf-8')
  candidates.add('gb18030')
  candidates.add('big5')

  for (const encoding of candidates) {
    try {
      const decoder = new TextDecoder(encoding, { fatal: true })
      const text = decoder.decode(buffer).replace(/^\uFEFF/, '')
      return { text, encoding }
    } catch {
      // Try the next candidate when the bytes are invalid for this encoding.
    }
  }

  return {
    text: new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, ''),
    encoding: 'utf-8'
  }
}

export class LyricsService {
  constructor(private readonly getTrack: (trackId: number) => LyricsTrack | null) {}

  async getForTrack(trackId: number): Promise<LyricsResult> {
    const track = this.getTrack(trackId)
    if (!track) {
      return {
        ...EMPTY_LYRICS,
        found: false,
        trackId,
        path: null,
        encoding: null,
        error: 'trackNotFound'
      }
    }

    const baseName = basename(track.path, extname(track.path))
    const candidates = [
      join(dirname(track.path), `${baseName}.lrc`),
      join(dirname(track.path), `${baseName}.LRC`)
    ]

    for (const candidate of candidates) {
      try {
        const buffer = await readFile(candidate)
        const decoded = decodeLyricsBuffer(buffer)
        const parsed = parseLrc(decoded.text)
        return {
          ...parsed,
          found: true,
          trackId,
          path: candidate,
          encoding: decoded.encoding,
          error: null
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT' || code === 'ENOTDIR') continue
        return {
          ...EMPTY_LYRICS,
          found: false,
          trackId,
          path: candidate,
          encoding: null,
          error: 'readFailed'
        }
      }
    }

    return { ...EMPTY_LYRICS, found: false, trackId, path: null, encoding: null, error: null }
  }
}
