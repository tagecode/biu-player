export interface LyricsMetadata {
  title: string | null
  artist: string | null
  album: string | null
  by: string | null
  offsetMs: number
}

export interface LyricsLine {
  timeMs: number
  text: string
}

export interface ParsedLyrics {
  metadata: LyricsMetadata
  lines: LyricsLine[]
}

export interface LyricsResult extends ParsedLyrics {
  found: boolean
  trackId: number
  path: string | null
  encoding: string | null
  error: string | null
}

const TIME_TAG = /^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/
const ENHANCED_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g
const META_TAG = /^(ti|ar|al|by|offset):(.*)$/i

function parseTimeTag(value: string): number | null {
  const match = TIME_TAG.exec(value)
  if (!match) return null

  const minutes = Number(match[1])
  const seconds = Number(match[2])
  const fraction = match[3] ? Number(match[3].padEnd(3, '0')) : 0
  return minutes * 60_000 + seconds * 1_000 + fraction
}

export function parseLrc(input: string): ParsedLyrics {
  const metadata: LyricsMetadata = {
    title: null,
    artist: null,
    album: null,
    by: null,
    offsetMs: 0
  }
  const rawLines: Array<{ rawTimeMs: number; text: string; order: number }> = []

  const source = input.replace(/^\uFEFF/, '')
  const textLines = source.split(/\r?\n/)

  for (let lineIndex = 0; lineIndex < textLines.length; lineIndex += 1) {
    let rest = textLines[lineIndex].trim()
    if (!rest) continue

    const times: number[] = []
    while (true) {
      const tag = /^\[([^\]]+)\]/.exec(rest)
      if (!tag) break

      const time = parseTimeTag(tag[1])
      if (time !== null) {
        times.push(time)
        rest = rest.slice(tag[0].length).trimStart()
        continue
      }

      const meta = META_TAG.exec(tag[1])
      if (meta) {
        const key = meta[1].toLowerCase()
        const value = meta[2].trim()
        if (key === 'offset') {
          const parsed = Number.parseInt(value, 10)
          if (Number.isFinite(parsed)) metadata.offsetMs = parsed
        } else if (value) {
          if (key === 'ti') metadata.title = value
          else if (key === 'ar') metadata.artist = value
          else if (key === 'al') metadata.album = value
          else if (key === 'by') metadata.by = value
        }
        rest = rest.slice(tag[0].length).trimStart()
        continue
      }

      break
    }

    if (times.length === 0 || !rest) continue
    const text = rest.replace(ENHANCED_TAG, '').trim()
    if (!text) continue
    for (const rawTimeMs of times) {
      rawLines.push({ rawTimeMs, text, order: lineIndex })
    }
  }

  const lines = rawLines
    .map((line) => ({
      timeMs: Math.max(0, line.rawTimeMs + metadata.offsetMs),
      text: line.text,
      order: line.order
    }))
    .sort((left, right) => left.timeMs - right.timeMs || left.order - right.order)
    .map(({ timeMs, text }) => ({ timeMs, text }))

  return { metadata, lines }
}

export function findActiveLyricIndex(lines: readonly LyricsLine[], positionMs: number): number {
  let low = 0
  let high = lines.length - 1
  let active = -1

  while (low <= high) {
    const middle = (low + high) >> 1
    if (lines[middle].timeMs <= positionMs) {
      active = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }

  return active
}
