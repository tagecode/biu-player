import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { launchApp, makeUserDataDir, removeUserDataDir, seedLibrary } from './helpers'

async function renderedRowCount(page: Page): Promise<number> {
  return page.locator('[data-testid^="track-row-"]').count()
}

test.describe('library virtualization', () => {
  test('renders a 100k-track library through virtualized pages', async () => {
    test.setTimeout(120_000)
    const userDataDir = makeUserDataDir()
    seedLibrary(userDataDir, 100_000)
    let app: ElectronApplication | null = null
    try {
      const runtime = await launchApp(userDataDir)
      app = runtime.app
      const { page } = runtime

      await expect(page.getByTestId('main-panel')).toBeVisible()
      await expect(page.getByTestId('track-row-1')).toBeVisible({ timeout: 30_000 })

      const initialRows = await renderedRowCount(page)
      expect(initialRows).toBeGreaterThan(0)
      expect(initialRows).toBeLessThan(60)

      const scroller = page.getByTestId('main-scroll')
      await scroller.evaluate((element) => {
        element.scrollTop = element.scrollHeight
      })
      await expect(page.getByTestId('track-row-100000')).toBeVisible({ timeout: 30_000 })
      expect(await renderedRowCount(page)).toBeLessThan(60)

      await page.getByTestId('library-search').fill('100000')
      await expect(page.getByTestId('track-row-100000')).toBeVisible({ timeout: 15_000 })
      await expect(page.locator('[data-testid^="track-row-"]')).toHaveCount(1)

      await page.getByTestId('library-search').fill('')
      await expect(page.getByTestId('track-row-1')).toBeVisible({ timeout: 15_000 })
      await page.getByTestId('track-sort-direction').click()
      await expect(page.getByTestId('track-row-100000')).toBeVisible({ timeout: 30_000 })
      expect(await renderedRowCount(page)).toBeLessThan(60)
    } finally {
      await app?.close()
      removeUserDataDir(userDataDir)
    }
  })
})
