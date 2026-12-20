import { expect, test } from '@playwright/test'
import { launchApp, makeUserDataDir, removeUserDataDir, type RunningApp } from './helpers'

test('launches the shell with an isolated preload API', async () => {
  const userDataDir = makeUserDataDir()
  let runtime: RunningApp | null = null

  try {
    runtime = await launchApp(userDataDir)
    const { page } = runtime

    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(page.getByTestId('sidebar')).toBeVisible()
    await expect(page).toHaveTitle('博音音乐播放器 · 0.1.0')

    const runtimeGlobals = await page.evaluate(() => {
      const scope = window as unknown as Record<string, unknown>
      return {
        require: typeof scope.require,
        process: typeof scope.process,
        electron: typeof scope.electron,
        biu: typeof scope.biu
      }
    })

    expect(runtimeGlobals).toEqual({
      require: 'undefined',
      process: 'undefined',
      electron: 'undefined',
      biu: 'object'
    })

    const apiSurface = await page.evaluate(() => Object.keys(window.biu).sort())
    expect(apiSurface).toEqual([
      'app',
      'config',
      'dialogs',
      'files',
      'library',
      'lyrics',
      'playback',
      'playlist',
      'window'
    ])

    const appInfo = await page.evaluate(() => window.biu.app.getInfo())
    expect(appInfo).toMatchObject({
      name: 'BiuPlayer',
      displayName: '博音音乐播放器',
      version: '0.1.0',
      isE2E: true,
      isPortable: false
    })
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})

test('persists theme, language and layout across restarts', async () => {
  const userDataDir = makeUserDataDir()
  let runtime: RunningApp | null = null

  try {
    runtime = await launchApp(userDataDir)
    const page = runtime.page

    await expect(page.getByTestId('sidebar')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect(page.getByTestId('nav-songs')).toHaveText('全部音乐')

    await page.getByTestId('settings-open').click()
    await expect(page.getByTestId('settings-dialog')).toBeVisible()

    await page.getByTestId('settings-language-en-US').click()
    await expect(page.getByTestId('nav-songs')).toHaveText('All Songs')

    await page.getByTestId('settings-nav-interface').click()
    await expect(page.getByTestId('settings-panel-interface')).toBeVisible()
    await page.getByTestId('settings-theme-dark').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await page.getByTestId('settings-done').click()
    await expect(page.getByTestId('settings-dialog')).toBeHidden()

    await page.getByTestId('toggle-lyrics').click()
    await expect(page.getByTestId('lyrics-panel')).toHaveCount(0)

    await runtime.app.close()
    runtime = null

    runtime = await launchApp(userDataDir)
    const restored = runtime.page

    await expect(restored.getByTestId('sidebar')).toBeVisible()
    await expect(restored.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(restored.getByTestId('nav-songs')).toHaveText('All Songs')
    await expect(restored.getByTestId('lyrics-panel')).toHaveCount(0)
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})
