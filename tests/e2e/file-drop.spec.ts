import { expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, makeUserDataDir, removeUserDataDir, writeSineWav } from './helpers'

test('highlights file drags and plays dropped audio', async () => {
  test.setTimeout(120_000)
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-drop-'))
  let app: ElectronApplication | null = null

  try {
    const filePath = join(musicDir, 'dropped.wav')
    writeSineWav(filePath, 1.0)
    const runtime = await launchApp(userDataDir)
    app = runtime.app
    const { page } = runtime
    await expect(page.getByTestId('app-shell')).toBeVisible()

    const cdp = await page.context().newCDPSession(page)
    const data = {
      items: [],
      files: [filePath],
      dragOperationsMask: 1
    }
    await cdp.send('Input.dispatchDragEvent', {
      type: 'dragEnter',
      x: 500,
      y: 400,
      data
    })
    await expect(page.getByTestId('file-drop-overlay')).toBeVisible()
    await cdp.send('Input.dispatchDragEvent', {
      type: 'dragOver',
      x: 500,
      y: 400,
      data
    })
    await cdp.send('Input.dispatchDragEvent', {
      type: 'drop',
      x: 500,
      y: 400,
      data
    })
    await expect(page.getByTestId('file-drop-overlay')).toBeHidden()

    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('playing')
    await expect
      .poll(async () =>
        page.evaluate(async () => (await window.biu.playback.getState()).track?.title)
      )
      .toBe('dropped')
  } finally {
    await app?.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})
