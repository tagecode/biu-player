import { expect, test, type Page } from '@playwright/test'
import { launchApp, makeUserDataDir, removeUserDataDir, type RunningApp } from './helpers'

async function expectNoLayoutOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const clippedSettingsNavigation = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid^="settings-nav-"]')
    )
      .filter((element) => element.scrollWidth > element.clientWidth + 1)
      .map((element) => element.textContent?.trim() ?? '')

    return {
      documentFits:
        document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      bodyFits: document.body.scrollWidth <= document.body.clientWidth + 1,
      clippedSettingsNavigation
    }
  })

  expect(metrics.documentFits).toBe(true)
  expect(metrics.bodyFits).toBe(true)
  expect(metrics.clippedSettingsNavigation).toEqual([])
}

test('switches languages at runtime without leaving stale copy or overflow', async () => {
  const userDataDir = makeUserDataDir()
  let runtime: RunningApp | null = null

  try {
    runtime = await launchApp(userDataDir)
    const { page } = runtime

    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await expect(page).toHaveTitle('博音音乐播放器 · 0.1.0')
    await expect(page.getByTestId('nav-songs')).toHaveText('全部音乐')

    await page.getByTestId('settings-open').click()
    await expect(page.getByTestId('settings-dialog')).toBeVisible()

    await page.getByTestId('settings-language-en-US').click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
    await expect(page).toHaveTitle('BiuPlayer · 0.1.0')
    await expect(page.getByTestId('nav-songs')).toHaveText('All Songs')
    await expect(page.getByTestId('settings-nav-general')).toHaveText('General')
    await expect(page.getByTestId('settings-nav-interface')).toHaveText('Interface')
    await expectNoLayoutOverflow(page)

    await page.getByTestId('settings-language-zh-TW').click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW')
    await expect(page).toHaveTitle('博音音樂播放器 · 0.1.0')
    await expect(page.getByTestId('nav-songs')).toHaveText('全部音樂')
    await expect(page.getByTestId('settings-nav-general')).toHaveText('一般')
    await expect(page.getByTestId('settings-nav-interface')).toHaveText('介面')
    await expectNoLayoutOverflow(page)

    await page.getByTestId('settings-language-zh-CN').click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await expect(page.getByTestId('nav-songs')).toHaveText('全部音乐')
    await expect(page.getByTestId('settings-nav-general')).toHaveText('常规')
    await expectNoLayoutOverflow(page)
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})
