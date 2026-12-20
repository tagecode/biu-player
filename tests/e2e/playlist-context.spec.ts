import { expect, test } from '@playwright/test'
import {
  launchApp,
  makeUserDataDir,
  removeUserDataDir,
  seedLibrary,
  type RunningApp
} from './helpers'

test('adds a library track to a playlist from the row context menu', async () => {
  const userDataDir = makeUserDataDir()
  seedLibrary(userDataDir, 2)
  let runtime: RunningApp | null = null

  try {
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(page.getByTestId('track-row-1')).toBeVisible()

    await page.getByTestId('sidebar-create-playlist').click()
    await page.getByTestId('playlist-name-input').fill('E2E Mix')
    await page.getByTestId('playlist-name-submit').click()
    await expect(page.getByTestId('playlist-name-dialog')).toBeHidden()
    await expect(page.getByTestId('playlist-panel')).toBeVisible()

    await page.getByTestId('nav-songs').click()
    await expect(page.getByTestId('track-row-1')).toBeVisible()
    await page.getByTestId('track-row-1').click({ button: 'right' })
    await expect(page.getByTestId('playlist-action-add')).toBeVisible()
    await page.getByTestId('playlist-action-add').hover()
    await expect(page.getByTestId('playlist-action-1')).toBeVisible()
    await page.getByTestId('playlist-action-1').click()

    await page.getByTestId('sidebar-playlist-1').click()
    await expect(page.getByTestId('playlist-panel')).toBeVisible()
    await expect(page.getByTestId('playlist-item-1')).toBeVisible()
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})
