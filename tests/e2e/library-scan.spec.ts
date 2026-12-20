import { expect, test } from '@playwright/test'
import { mkdtempSync, rmSync, unlinkSync } from 'node:fs'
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

test('rescans incrementally and marks deleted files as missing', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-scan-'))
  let runtime: RunningApp | null = null

  try {
    writeSineWav(join(musicDir, 'a.wav'), 1.0)
    writeSineWav(join(musicDir, 'b.wav'), 1.0)
    runtime = await launchApp(userDataDir)
    const { page } = runtime
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
    }, musicDir)

    const first = await scanLibrary(page)
    expect(first).toMatchObject({ phase: 'completed', filesScanned: 2, tracksFound: 2, errors: 0 })
    expect(await page.evaluate(async () => window.biu.library.getSummary())).toMatchObject({
      tracks: 2,
      missing: 0
    })

    writeSineWav(join(musicDir, 'a.wav'), 0.5)
    writeSineWav(join(musicDir, 'c.wav'), 1.0)
    const second = await scanLibrary(page)
    expect(second).toMatchObject({ phase: 'completed', filesScanned: 3, tracksFound: 2, errors: 0 })
    expect(await page.evaluate(async () => window.biu.library.getSummary())).toMatchObject({
      tracks: 3,
      missing: 0
    })

    unlinkSync(join(musicDir, 'b.wav'))
    const third = await scanLibrary(page)
    expect(third).toMatchObject({ phase: 'completed', filesScanned: 2, tracksFound: 0, errors: 0 })
    expect(await page.evaluate(async () => window.biu.library.getSummary())).toMatchObject({
      tracks: 2,
      missing: 1
    })
    const missing = await page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({ search: 'b' })
      return result.items.find((track) => track.filename === 'b.wav') ?? null
    })
    expect(missing?.missing).toBe(true)
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})
