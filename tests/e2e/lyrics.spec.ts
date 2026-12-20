import { expect, test } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  launchApp,
  makeUserDataDir,
  removeUserDataDir,
  scanLibrary,
  writeSineWav,
  type RunningApp
} from './helpers'

function lrcTimestamp(timeMs: number): string {
  const totalSeconds = timeMs / 1000
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0')
  const seconds = (totalSeconds % 60).toFixed(2).padStart(5, '0')
  return `[${minutes}:${seconds}]`
}

test('loads synced lyrics, seeks by line, scrolls and shows a no-lyrics state', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-lyrics-'))
  let runtime: RunningApp | null = null

  try {
    writeSineWav(join(musicDir, 'song.wav'), 13)
    writeSineWav(join(musicDir, 'plain.wav'), 1)
    const lines = Array.from({ length: 40 }, (_, index) => {
      const timestamp = lrcTimestamp(index * 300)
      return `${timestamp}第${index + 1}行歌词`
    }).join('\n')
    writeFileSync(join(musicDir, 'song.lrc'), `[ti:星夜]\n[ar:博音]\n${lines}\n`, 'utf8')

    runtime = await launchApp(userDataDir)
    const { page } = runtime

    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
    }, musicDir)
    const scan = await scanLibrary(page)
    expect(scan.phase).toBe('completed')
    expect(scan.tracksFound).toBe(2)

    const tracks = await page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({ limit: 10 })
      return result.items.map((track) => ({ id: track.id, title: track.title }))
    })
    const lyricsTrack = tracks.find((track) => track.title === 'song')
    const plainTrack = tracks.find((track) => track.title === 'plain')
    if (!lyricsTrack || !plainTrack) {
      throw new Error('Expected the scanned WAV tracks')
    }

    await page.evaluate(() => {
      const scope = window as unknown as {
        __playbackSample?: { positionMs: number; at: number } | null
      }
      scope.__playbackSample = null
      window.biu.playback.onStateChanged((state) => {
        scope.__playbackSample = { positionMs: state.positionMs, at: performance.now() }
      })
    })

    await page.evaluate(async (trackId) => {
      await window.biu.playback.playTrack(trackId)
    }, lyricsTrack.id)

    await expect(page.getByTestId('lyrics-lines')).toBeVisible()
    await expect(page.getByTestId('lyrics-line-0')).toHaveAttribute('aria-current', 'true')

    const syncError = await page.evaluate(async () => {
      const started = performance.now()
      const scope = window as unknown as {
        __playbackSample?: { positionMs: number; at: number } | null
      }
      while (performance.now() - started < 5000) {
        const line = document.querySelector('[data-testid="lyrics-line-1"]')
        const sample = scope.__playbackSample
        if (line?.getAttribute('aria-current') === 'true' && sample) {
          const current = sample.positionMs + (performance.now() - sample.at)
          return Math.abs(current - 300)
        }
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      return null
    })
    expect(syncError).not.toBeNull()
    expect(syncError ?? Infinity).toBeLessThan(200)

    await page.evaluate(async () => {
      await window.biu.playback.pause()
    })

    await page.getByTestId('lyrics-line-3').click()
    await expect
      .poll(async () =>
        page.evaluate(async () => {
          const state = await window.biu.playback.getState()
          return Math.abs(state.positionMs - 900)
        })
      )
      .toBeLessThan(100)
    await expect(page.getByTestId('lyrics-line-3')).toHaveAttribute('aria-current', 'true')

    await page.evaluate(async () => {
      await window.biu.playback.seek(9000)
    })
    await expect(page.getByTestId('lyrics-line-30')).toHaveAttribute('aria-current', 'true')
    await expect(page.getByTestId('lyrics-line-30')).toBeInViewport()

    await page.evaluate(async (trackId) => {
      await window.biu.playback.playTrack(trackId)
    }, plainTrack.id)
    await expect(page.getByTestId('lyrics-no-lyrics')).toBeVisible()
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})
