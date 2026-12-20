import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeLyricsBuffer, LyricsService } from '../../src/main/services/lyrics-service'
import { findActiveLyricIndex, parseLrc } from '../../src/shared/lyrics'

const UTF8_B64 =
  'W3RpOua1i+ivlV0KW2FyOuWNmumfs10KW29mZnNldDorMTAwXQpbMDA6MDAuMDBd56ys5LiA6KGM5q2M6K+NClswMDowMS4wMF3nrKzkuozooYzmrYzor40K'
const GBK_B64 =
  'W3RpOrLiytRdClthcjqyqdL0XQpbb2Zmc2V0OisxMDBdClswMDowMC4wMF212tK70NC46LTKClswMDowMS4wMF212rb+0NC46LTKCg=='
const BIG5_B64 =
  'W3RpOrT6uNVdClthcjqz1a21XQpbMDA6MDAuMDBdssSkQKbmunG1/ApbMDA6MDEuMDBdssSkR6bmunG1/Ao='

describe('parseLrc', () => {
  it('parses metadata, offset, multiple timestamps and enhanced tags', () => {
    const parsed = parseLrc(
      '[ti:夜曲]\n[ar:周杰伦]\n[al:十一月的萧邦]\n[by:someone]\n[offset:+250]\n[00:01.00][00:02.50]第一句<00:01.50>歌词\n[00:00.50]前一句\n'
    )

    expect(parsed.metadata).toEqual({
      title: '夜曲',
      artist: '周杰伦',
      album: '十一月的萧邦',
      by: 'someone',
      offsetMs: 250
    })
    expect(parsed.lines).toEqual([
      { timeMs: 750, text: '前一句' },
      { timeMs: 1250, text: '第一句歌词' },
      { timeMs: 2750, text: '第一句歌词' }
    ])
  })

  it('handles BOM, CRLF and untimed metadata lines', () => {
    const parsed = parseLrc(
      '\uFEFF[ti:Tiny]\r\n[00:01.00] one \r\n[00:02.00]   \r\n[length:03:00]\r\n[00:03.00]two\r\n'
    )

    expect(parsed.metadata.title).toBe('Tiny')
    expect(parsed.lines).toEqual([
      { timeMs: 1000, text: 'one' },
      { timeMs: 3000, text: 'two' }
    ])
  })

  it('clamps a negative offset to zero', () => {
    const parsed = parseLrc('[offset:-500]\n[00:00.20]late\n')
    expect(parsed.metadata.offsetMs).toBe(-500)
    expect(parsed.lines).toEqual([{ timeMs: 0, text: 'late' }])
  })
})

describe('findActiveLyricIndex', () => {
  const lines = [
    { timeMs: 0, text: 'a' },
    { timeMs: 1000, text: 'b' },
    { timeMs: 2000, text: 'c' }
  ]

  it('finds the latest line at or before the position', () => {
    expect(findActiveLyricIndex(lines, -1)).toBe(-1)
    expect(findActiveLyricIndex(lines, 0)).toBe(0)
    expect(findActiveLyricIndex(lines, 999)).toBe(0)
    expect(findActiveLyricIndex(lines, 1000)).toBe(1)
    expect(findActiveLyricIndex(lines, 5000)).toBe(2)
  })
})

describe('lyrics encoding detection', () => {
  it('decodes UTF-8, GBK and Big5 content', () => {
    const utf8 = decodeLyricsBuffer(Buffer.from(UTF8_B64, 'base64'))
    expect(utf8.text).toContain('第一行歌词')
    expect(utf8.encoding).toBe('utf-8')

    const gbk = decodeLyricsBuffer(Buffer.from(GBK_B64, 'base64'))
    expect(gbk.text).toContain('第一行歌词')
    expect(gbk.encoding).toBe('gb18030')

    const big5 = decodeLyricsBuffer(Buffer.from(BIG5_B64, 'base64'))
    expect(big5.text).toContain('第一行歌詞')
    expect(big5.encoding).toBe('big5')
  })
})

describe('LyricsService', () => {
  it('loads a same-name LRC file and reports a missing track', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'biu-lyrics-'))
    try {
      const audioPath = join(directory, '夜曲.mp3')
      writeFileSync(join(directory, '夜曲.lrc'), Buffer.from(UTF8_B64, 'base64'))
      const service = new LyricsService((trackId) =>
        trackId === 7 ? { id: 7, path: audioPath } : null
      )

      const result = await service.getForTrack(7)
      expect(result).toMatchObject({
        found: true,
        trackId: 7,
        error: null,
        encoding: 'utf-8'
      })
      expect(result.metadata.title).toBe('测试')
      expect(result.lines).toHaveLength(2)

      const missingTrack = await service.getForTrack(999)
      expect(missingTrack.found).toBe(false)
      expect(missingTrack.error).toBe('trackNotFound')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('finds an uppercase .LRC suffix and returns no error when absent', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'biu-lyrics-'))
    try {
      const audioPath = join(directory, 'Song.flac')
      writeFileSync(join(directory, 'Song.LRC'), '[ti:Song]\n[00:00.00]line\n')
      const service = new LyricsService(() => ({ id: 8, path: audioPath }))

      const found = await service.getForTrack(8)
      expect(found.found).toBe(true)
      expect(found.metadata.title).toBe('Song')

      const absentService = new LyricsService(() => ({
        id: 9,
        path: join(directory, 'without-lyrics.flac')
      }))
      const absent = await absentService.getForTrack(9)
      expect(absent.found).toBe(false)
      expect(absent.error).toBeNull()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
