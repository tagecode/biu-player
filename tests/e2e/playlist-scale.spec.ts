import { expect, test, type Page } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { launchApp, makeUserDataDir, removeUserDataDir, seedLibrary, seedPlaylist } from './helpers'

function itemIds(page: Page): Promise<number[]> {
  return page
    .locator('[role="listitem"][data-testid^="playlist-item-"]')
    .evaluateAll((elements) =>
      elements.map((element) =>
        Number((element.getAttribute('data-testid') ?? '').replace('playlist-item-', ''))
      )
    )
}

test('virtualizes and searches a 10k-track playlist', async () => {
  test.setTimeout(120_000)
  const userDataDir = makeUserDataDir()
  seedLibrary(userDataDir, 10_000)
  const playlistId = seedPlaylist(userDataDir, 10_000, '10k playlist')
  let app: ElectronApplication | null = null

  try {
    const runtime = await launchApp(userDataDir)
    app = runtime.app
    const { page } = runtime

    await page.getByTestId(`sidebar-playlist-${playlistId}`).click()
    await expect(page.getByTestId('playlist-panel')).toBeVisible()
    await expect(page.getByTestId('playlist-title')).toHaveText('10k playlist')
    await expect(
      page.locator('[role="listitem"][data-testid^="playlist-item-"]').first()
    ).toBeVisible({
      timeout: 30_000
    })

    const initialRows = await page
      .locator('[role="listitem"][data-testid^="playlist-item-"]')
      .count()
    expect(initialRows).toBeGreaterThan(0)
    expect(initialRows).toBeLessThan(60)

    const scroller = page.getByTestId('playlist-items').locator('..')
    await scroller.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await expect(page.getByTestId('playlist-items').getByText('Track 010000')).toBeVisible({
      timeout: 30_000
    })
    expect(
      await page.locator('[role="listitem"][data-testid^="playlist-item-"]').count()
    ).toBeLessThan(60)

    await page.getByTestId('playlist-search').fill('010000')
    await expect(page.getByTestId('playlist-items').getByText('Track 010000')).toBeVisible({
      timeout: 15_000
    })
    await expect.poll(() => itemIds(page)).toHaveLength(1)

    await page.getByTestId('playlist-search').fill('')
    await expect(page.getByTestId('playlist-items').getByText('Track 000001')).toBeVisible({
      timeout: 15_000
    })

    await page.getByTestId('playlist-sort').selectOption('manual')
    const manual = await page.evaluate(async (playlistId) => {
      const result = await window.biu.playlist.getItems({ playlistId, sortBy: 'manual', limit: 3 })
      return result.items.map((item) => item.itemId)
    }, playlistId)
    expect(manual).toHaveLength(3)

    const [firstItem, secondItem, thirdItem] = manual
    if (firstItem === undefined || secondItem === undefined || thirdItem === undefined) {
      throw new Error('playlist items were not loaded')
    }
    const targetBox = await page.getByTestId(`playlist-item-${thirdItem}`).boundingBox()
    if (!targetBox) throw new Error('playlist target row was not visible')
    await page
      .getByTestId(`playlist-item-${firstItem}`)
      .dragTo(page.getByTestId(`playlist-item-${thirdItem}`), {
        targetPosition: { x: 20, y: Math.max(2, targetBox.height - 2) }
      })
    await expect
      .poll(async () => (await itemIds(page)).slice(0, 3))
      .toEqual([secondItem, thirdItem, firstItem])
  } finally {
    await app?.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})
