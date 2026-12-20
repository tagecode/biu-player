import { expect, test } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  launchApp,
  makeUserDataDir,
  removeUserDataDir,
  writeSineWav,
  type RunningApp
} from './helpers'

test('scans a folder, shows a track, and plays it', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-library-'))
  let runtime: RunningApp | null = null

  try {
    writeSineWav(join(musicDir, 'sine.wav'), 1.5)
    runtime = await launchApp(userDataDir)
    const { page } = runtime

    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(page.getByTestId('empty-library')).toBeVisible()

    const scan = await page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
      await window.biu.library.startScan()
      const deadline = Date.now() + 15_000
      while (Date.now() < deadline) {
        const progress = await window.biu.library.getProgress()
        if (
          progress.phase === 'completed' ||
          progress.phase === 'error' ||
          progress.phase === 'cancelled'
        ) {
          return progress
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      throw new Error('Timed out waiting for library scan')
    }, musicDir)
    expect(scan.phase).toBe('completed')
    expect(scan.tracksFound).toBe(1)

    const firstTrack = await page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({ limit: 1, offset: 0 })
      return result.items[0] ?? null
    })
    expect(firstTrack?.title).toBe('sine')

    await expect(page.getByTestId(`track-row-${firstTrack?.id}`)).toBeVisible()
    await page.getByTestId(`track-row-${firstTrack?.id}`).click()

    await expect(page.getByTestId('player-track-title')).toHaveText('sine')
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('playing')
    await expect(page.getByTestId('player-play')).toHaveAttribute('aria-label', '暂停')

    await expect
      .poll(async () =>
        page.evaluate(async () => {
          const state = await window.biu.playback.getState()
          return state.positionMs
        })
      )
      .toBeGreaterThan(100)

    await page.getByTestId('player-play').click()
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('paused')
    await expect(page.getByTestId('player-play')).toHaveAttribute('aria-label', '播放')

    await page.getByTestId('player-stop').click()
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('stopped')
    await expect(page.getByTestId('player-play')).toHaveAttribute('aria-label', '播放')
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})
