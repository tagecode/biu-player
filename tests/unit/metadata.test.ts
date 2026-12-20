import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseTrackMetadata } from '../../src/main/services/metadata'

const temporaryDirectories: string[] = []
const ffmpeg = process.env.BIU_FFMPEG ?? 'ffmpeg'

function hasFfmpeg(): boolean {
  try {
    execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const canRunFfmpeg = hasFfmpeg()

function makeDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'biu-metadata-'))
  temporaryDirectories.push(directory)
  return directory
}

function encodeTone(
  output: string,
  codec: string,
  extra: string[] = [],
  metadata: Record<string, string> = {}
): void {
  const metadataArgs = Object.entries(metadata).flatMap(([key, value]) => [
    '-metadata',
    `${key}=${value}`
  ])
  execFileSync(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-ac',
      '2',
      '-ar',
      '44100',
      '-c:a',
      codec,
      ...extra,
      ...metadataArgs,
      output
    ],
    { stdio: 'pipe' }
  )
}

const tags: Record<string, string> = {
  title: '夜曲',
  artist: '周杰伦',
  album: '十一月的萧邦',
  album_artist: '周杰伦',
  genre: 'Pop',
  date: '2005',
  track: '3/12',
  disc: '1/2'
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('parseTrackMetadata', () => {
  it.skipIf(!canRunFfmpeg)(
    'reads common tags and builds compact pinyin from MP3, FLAC, M4A and OGG',
    async () => {
      const directory = makeDirectory()
      const fixtures = [
        ['sample.mp3', 'libmp3lame', ['-q:a', '4']],
        ['sample.flac', 'flac', []],
        ['sample.m4a', 'aac', ['-b:a', '128k']],
        ['sample.ogg', 'libvorbis', ['-q:a', '4']]
      ] as const

      for (const [filename, codec, extra] of fixtures) {
        const path = join(directory, filename)
        encodeTone(path, codec, [...extra], tags)
        const parsed = await parseTrackMetadata(9, path, statSync(path))

        expect(parsed.title).toBe('夜曲')
        expect(parsed.artist).toBe('周杰伦')
        expect(parsed.album).toBe('十一月的萧邦')
        expect(parsed.albumArtist).toBe('周杰伦')
        expect(parsed.genre).toBe('Pop')
        expect(parsed.year).toBe(2005)
        expect(parsed.trackNo).toBe(3)
        expect(parsed.discNo).toBe(1)
        expect(parsed.format).toBe(filename.split('.').at(-1)?.toUpperCase())
        expect(parsed.durationMs).toBeGreaterThan(500)
        expect(parsed.durationMs).toBeLessThan(1500)
        expect(parsed.searchText).toContain('yequ')
        expect(parsed.searchText).toContain('zhoujielun')
        expect(parsed.pinyin).toContain('yequ')
        expect(parsed.pinyinInitials).toContain('yq')
        expect(parsed.searchText).toContain('yq')
      }
    },
    30_000
  )

  it.skipIf(!canRunFfmpeg)('reads Japanese tags without mojibake', async () => {
    const directory = makeDirectory()
    const path = join(directory, 'yoru.mp3')
    encodeTone(path, 'libmp3lame', ['-q:a', '4'], {
      title: '夜に駆ける',
      artist: 'YOASOBI',
      album: 'THE BOOK'
    })
    const parsed = await parseTrackMetadata(2, path, statSync(path))

    expect(parsed.title).toBe('夜に駆ける')
    expect(parsed.artist).toBe('YOASOBI')
    expect(parsed.album).toBe('THE BOOK')
    expect(parsed.searchText).toContain('yoru')
    expect(parsed.pinyinInitials.length).toBeGreaterThan(0)
  })

  it('falls back to the filename when a WAV file has no tags', async () => {
    const directory = makeDirectory()
    const path = join(directory, 'untitled tone.wav')
    const sampleRate = 44100
    const dataSize = sampleRate * 2 * 2
    const buffer = Buffer.alloc(44 + dataSize)
    buffer.write('RIFF', 0)
    buffer.writeUInt32LE(36 + dataSize, 4)
    buffer.write('WAVE', 8)
    buffer.write('fmt ', 12)
    buffer.writeUInt32LE(16, 16)
    buffer.writeUInt16LE(1, 20)
    buffer.writeUInt16LE(2, 22)
    buffer.writeUInt32LE(sampleRate, 24)
    buffer.writeUInt32LE(sampleRate * 4, 28)
    buffer.writeUInt16LE(4, 32)
    buffer.writeUInt16LE(16, 34)
    buffer.write('data', 36)
    buffer.writeUInt32LE(dataSize, 40)
    writeFileSync(path, buffer)

    const parsed = await parseTrackMetadata(3, path, statSync(path))

    expect(parsed.title).toBe('untitled tone')
    expect(parsed.artist).toBe('')
    expect(parsed.format).toBe('WAV')
    expect(parsed.durationMs).toBeGreaterThan(900)
    expect(parsed.searchText).toContain('untitled tone')
  })
})
