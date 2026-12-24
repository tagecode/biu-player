import { expect, test } from '@playwright/test'
import { launchApp, makeUserDataDir, removeUserDataDir } from '../e2e/helpers'

test.describe('local native window state', () => {
  test.skip(process.platform === 'linux', 'window opacity is compositor-dependent on Linux')

  test('applies always-on-top, opacity and bounds to the native window and restores them', async () => {
    const userDataDir = makeUserDataDir()
    let runtime: Awaited<ReturnType<typeof launchApp>> | null = null

    try {
      runtime = await launchApp(userDataDir)
      await expect(runtime.page.getByTestId('app-shell')).toBeVisible()

      const state = await runtime.page.evaluate(async () => {
        await window.biu.window.setAlwaysOnTop(true)
        return window.biu.window.setOpacity(0.73)
      })
      expect(state.isAlwaysOnTop).toBe(true)
      expect(state.opacity).toBeCloseTo(0.73, 2)

      await runtime.app.evaluate(({ BrowserWindow, screen }) => {
        const window = BrowserWindow.getAllWindows()[0]
        if (!window) throw new Error('No BrowserWindow found')
        const area = screen.getPrimaryDisplay().workArea
        const width = Math.min(1000, area.width - 160)
        const height = Math.min(700, area.height - 160)
        window.setBounds({ x: area.x + 80, y: area.y + 80, width, height })
      })
      await runtime.page.waitForTimeout(250)

      const expected = await runtime.app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0]
        if (!window) throw new Error('No BrowserWindow found')
        return {
          bounds: window.getNormalBounds(),
          isAlwaysOnTop: window.isAlwaysOnTop(),
          opacity: window.getOpacity()
        }
      })
      expect(expected.isAlwaysOnTop).toBe(true)
      expect(expected.opacity).toBeCloseTo(0.73, 2)

      await runtime.app.close()
      runtime = await launchApp(userDataDir)
      await expect(runtime.page.getByTestId('app-shell')).toBeVisible()

      await expect
        .poll(async () => runtime!.page.evaluate(() => window.biu.window.getState()))
        .toMatchObject({ isAlwaysOnTop: true })
      await expect
        .poll(async () =>
          runtime!.page.evaluate(async () => (await window.biu.window.getState()).opacity)
        )
        .toBeCloseTo(0.73, 2)
      await expect
        .poll(async () => {
          const bounds = await runtime!.app.evaluate(({ BrowserWindow }) => {
            const window = BrowserWindow.getAllWindows()[0]
            return window?.getNormalBounds() ?? null
          })
          if (!bounds) return false
          return (
            Math.abs(bounds.x - expected.bounds.x) <= 4 &&
            Math.abs(bounds.y - expected.bounds.y) <= 4 &&
            Math.abs(bounds.width - expected.bounds.width) <= 4 &&
            Math.abs(bounds.height - expected.bounds.height) <= 4
          )
        })
        .toBe(true)

      const restored = await runtime.app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0]
        if (!window) throw new Error('No BrowserWindow found')
        return window.getBounds()
      })
      expect(Math.abs(restored.x - expected.bounds.x)).toBeLessThanOrEqual(4)
      expect(Math.abs(restored.y - expected.bounds.y)).toBeLessThanOrEqual(4)
      expect(Math.abs(restored.width - expected.bounds.width)).toBeLessThanOrEqual(4)
      expect(Math.abs(restored.height - expected.bounds.height)).toBeLessThanOrEqual(4)

      const config = await runtime.page.evaluate(() => window.biu.config.get())
      expect(config.window.alwaysOnTop).toBe(true)
      expect(config.window.opacity).toBeCloseTo(0.73, 2)
      expect(Math.abs(config.window.width - expected.bounds.width)).toBeLessThanOrEqual(4)
      expect(Math.abs(config.window.height - expected.bounds.height)).toBeLessThanOrEqual(4)
    } finally {
      if (runtime) await runtime.app.close().catch(() => undefined)
      removeUserDataDir(userDataDir)
    }
  })
})
