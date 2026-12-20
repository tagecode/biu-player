import { expect, test } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  launchApp,
  makeUserDataDir,
  removeUserDataDir,
  scanLibrary,
  waitForScan,
  writeSineWav,
  type RunningApp
} from './helpers'

const FILE_COUNT = 1500

test('pauses, resumes and cancels a scan without duplicating tracks', async () => {
  test.setTimeout(180_000)
  const userDataDir = makeUserDataDir()
  const firstDir = mkdtempSync(join(tmpdir(), 'biu-player-pause-'))
  const secondDir = mkdtempSync(join(tmpdir(), 'biu-player-cancel-'))
  let runtime: RunningApp | null = null

  try {
    for (let index = 0; index < FILE_COUNT; index += 1) {
      writeSineWav(join(firstDir, `track-${String(index).padStart(4, '0')}.wav`), 0.05)
      writeSineWav(join(secondDir, `track-${String(index).padStart(4, '0')}.wav`), 0.05)
    }

    runtime = await launchApp(userDataDir)
    const { page } = runtime
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
    }, firstDir)

    const paused = await page.evaluate(async () => {
      await window.biu.library.startScan()
      await new Promise((resolve) => setTimeout(resolve, 50))
      return window.biu.library.pauseScan()
    })
    expect(paused.phase).toBe('paused')
    expect(paused.active).toBe(true)

    await page.waitForTimeout(250)
    expect(await page.evaluate(async () => (await window.biu.library.getProgress()).phase)).toBe(
      'paused'
    )

    await page.evaluate(async () => {
      await window.biu.library.resumeScan()
    })
    const first = await waitForScan(page)
    expect(first).toMatchObject({ phase: 'completed', tracksFound: FILE_COUNT, errors: 0 })
    expect(await page.evaluate(async () => window.biu.library.getSummary())).toMatchObject({
      tracks: FILE_COUNT
    })

    await page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
      await window.biu.library.startScan()
      await new Promise((resolve) => setTimeout(resolve, 20))
      await window.biu.library.cancelScan()
    }, secondDir)
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.library.getProgress()).phase))
      .toBe('cancelled')
    const cancelled = await page.evaluate(async () => window.biu.library.getProgress())
    expect(cancelled).toMatchObject({ phase: 'cancelled', active: false })

    const resumedAfterCancel = await scanLibrary(page)
    expect(resumedAfterCancel.phase).toBe('completed')
    expect(resumedAfterCancel.errors).toBe(0)
    expect(resumedAfterCancel.filesScanned).toBe(FILE_COUNT * 2)
    // The cancelled scan may already have parsed part of the second directory.
    expect(resumedAfterCancel.tracksFound).toBeGreaterThanOrEqual(0)
    expect(resumedAfterCancel.tracksFound).toBeLessThanOrEqual(FILE_COUNT)
    expect(await page.evaluate(async () => window.biu.library.getSummary())).toMatchObject({
      tracks: FILE_COUNT * 2
    })
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(firstDir, { recursive: true, force: true })
    rmSync(secondDir, { recursive: true, force: true })
  }
})
