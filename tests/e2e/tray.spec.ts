import { expect, test } from '@playwright/test'
import { launchApp, makeUserDataDir, removeUserDataDir, type RunningApp } from './helpers'

test('hides the window on close when close-to-tray is enabled', async () => {
  const userDataDir = makeUserDataDir()
  let runtime: RunningApp | null = null

  try {
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()

    await page.getByTestId('settings-open').click()
    await expect(page.getByTestId('settings-dialog')).toBeVisible()
    await page.getByTestId('settings-close-to-tray').click()
    await expect(page.getByTestId('settings-close-to-tray')).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('settings-done').click()

    const closeToTray = await page.evaluate(async () => {
      const config = await window.biu.config.get()
      return config.window.closeToTray
    })
    expect(closeToTray).toBe(true)

    await page.evaluate(async () => {
      await window.biu.window.close()
    })

    await expect
      .poll(
        async () =>
          runtime!.app.evaluate(({ BrowserWindow }) => {
            const windows = BrowserWindow.getAllWindows()
            return {
              count: windows.length,
              visible: windows.some((window) => window.isVisible()),
              destroyed: windows.some((window) => window.isDestroyed())
            }
          }),
        { timeout: 10_000 }
      )
      .toEqual({ count: 1, visible: false, destroyed: false })

    await runtime.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.show()
    })
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})
