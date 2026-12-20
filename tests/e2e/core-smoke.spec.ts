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

test('walks the core path: import, scan, skip corruption, play/pause/seek/next, theme', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-core-'))
  let runtime: RunningApp | null = null

  try {
    writeSineWav(join(musicDir, 'alpha.wav'), 3)
    writeSineWav(join(musicDir, 'beta.wav'), 3)
    writeFileSync(join(musicDir, 'corrupt.m4a'), Buffer.from('....ftypM4A garbage'))

    runtime = await launchApp(userDataDir)
    const { page } = runtime

    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
    }, musicDir)

    const scan = await scanLibrary(page)
    expect(scan).toMatchObject({ phase: 'completed', tracksFound: 2, errors: 1 })

    const tracks = await page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({
        sortBy: 'title',
        sortDirection: 'asc'
      })
      return result.items.map((track) => ({
        id: track.id,
        title: track.title,
        filename: track.filename
      }))
    })
    expect(tracks.map((track) => track.title)).toEqual(['alpha', 'beta'])
    expect(tracks.some((track) => track.filename === 'corrupt.m4a')).toBe(false)

    const alpha = tracks[0]
    await page.getByTestId(`track-row-${alpha.id}`).click()
    await expect(page.getByTestId('player-track-title')).toHaveText('alpha')
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('playing')

    await page.getByTestId('player-play').click()
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('paused')

    const afterSeek = await page.evaluate(async () => {
      await window.biu.playback.seek(1500)
      return window.biu.playback.getState()
    })
    expect(afterSeek.positionMs).toBeGreaterThanOrEqual(1400)
    expect(afterSeek.status).toBe('paused')

    await page.getByTestId('player-play').click()
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('playing')

    await page.getByTestId('player-next').click()
    await expect(page.getByTestId('player-track-title')).toHaveText('beta')
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('playing')

    await page.getByTestId('settings-open').click()
    await expect(page.getByTestId('settings-dialog')).toBeVisible()
    await page.getByTestId('settings-nav-interface').click()
    await page.getByTestId('settings-theme-dark').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.getByTestId('settings-done').click()
    await expect(page.getByTestId('settings-dialog')).toBeHidden()
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})
