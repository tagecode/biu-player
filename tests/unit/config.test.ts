import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, mergeConfig, normalizeConfig, type ConfigIssue } from '@shared/config'

describe('config normalization', () => {
  it('deeply merges a patch without mutating the defaults', () => {
    const next = mergeConfig(DEFAULT_CONFIG, {
      theme: 'dark',
      layout: { showLyrics: false },
      playback: { volume: 0.3 }
    })

    expect(next.theme).toBe('dark')
    expect(next.layout.showLyrics).toBe(false)
    expect(next.layout.sidebarWidth).toBe(DEFAULT_CONFIG.layout.sidebarWidth)
    expect(next.playback.volume).toBe(0.3)
    expect(DEFAULT_CONFIG.theme).toBe('light')
    expect(DEFAULT_CONFIG.layout.showLyrics).toBe(true)
  })

  it('falls back for unknown enums and clamps numeric ranges', () => {
    const next = normalizeConfig({
      theme: 'neon',
      language: 'ja-JP',
      layout: {
        sidebarWidth: 1,
        lyricsWidth: 9999,
        libraryView: 'unknown'
      },
      playback: { volume: 10, mode: 'loop' },
      window: { opacity: 0, alwaysOnTop: 'yes' },
      lyrics: { syncEnabled: 'no' }
    })

    expect(next.theme).toBe('light')
    expect(next.language).toBe('zh-CN')
    expect(next.layout.sidebarWidth).toBe(200)
    expect(next.layout.lyricsWidth).toBe(520)
    expect(next.layout.libraryView).toBe('songs')
    expect(next.playback.volume).toBe(1)
    expect(next.playback.mode).toBe('sequence')
    expect(next.window.opacity).toBe(0.35)
    expect(next.window.alwaysOnTop).toBe(false)
    expect(next.lyrics.syncEnabled).toBe(true)
  })

  it('keeps valid nested values untouched', () => {
    const next = normalizeConfig({
      theme: 'dark',
      language: 'en-US',
      layout: {
        sidebarWidth: 320,
        lyricsWidth: 400,
        showSidebar: false,
        showLyrics: true,
        libraryView: 'albums'
      },
      playback: {
        volume: 0.5,
        muted: true,
        mode: 'shuffle',
        outputDeviceId: 'device-1'
      },
      window: {
        width: 1440,
        height: 900,
        x: 12,
        y: 34,
        alwaysOnTop: true,
        opacity: 0.8,
        closeToTray: true
      },
      library: { excludeHidden: false },
      lyrics: { syncEnabled: false }
    })

    expect(next).toMatchObject({
      theme: 'dark',
      language: 'en-US',
      layout: {
        sidebarWidth: 320,
        lyricsWidth: 400,
        showSidebar: false,
        showLyrics: true,
        libraryView: 'albums'
      },
      playback: {
        volume: 0.5,
        muted: true,
        mode: 'shuffle',
        outputDeviceId: 'device-1'
      },
      window: {
        width: 1440,
        height: 900,
        x: 12,
        y: 34,
        alwaysOnTop: true,
        opacity: 0.8,
        closeToTray: true
      },
      library: { excludeHidden: false },
      lyrics: { syncEnabled: false }
    })
  })

  it('reports invalid and out-of-range values while falling back', () => {
    const issues: ConfigIssue[] = []
    const next = normalizeConfig(
      {
        theme: 'neon',
        layout: { sidebarWidth: 10, showSidebar: 'yes' },
        playback: { volume: 2, mode: 'repeat' },
        window: { opacity: 0, x: 'abc' },
        library: { excludeHidden: 1 }
      },
      (issue) => issues.push(issue)
    )

    expect(next.theme).toBe('light')
    expect(next.layout.sidebarWidth).toBe(200)
    expect(next.layout.showSidebar).toBe(true)
    expect(next.playback.volume).toBe(1)
    expect(next.playback.mode).toBe('sequence')
    expect(next.window.opacity).toBe(0.35)
    expect(next.window.x).toBeNull()
    expect(next.library.excludeHidden).toBe(true)

    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'theme', reason: 'invalid-value' }),
        expect.objectContaining({ path: 'layout.sidebarWidth', reason: 'out-of-range' }),
        expect.objectContaining({ path: 'layout.showSidebar', reason: 'invalid-type' }),
        expect.objectContaining({ path: 'playback.volume', reason: 'out-of-range' }),
        expect.objectContaining({ path: 'playback.mode', reason: 'invalid-value' }),
        expect.objectContaining({ path: 'window.opacity', reason: 'out-of-range' }),
        expect.objectContaining({ path: 'window.x', reason: 'invalid-type' }),
        expect.objectContaining({ path: 'library.excludeHidden', reason: 'invalid-type' })
      ])
    )
  })
})
