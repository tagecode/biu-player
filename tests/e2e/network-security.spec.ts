import { expect, test } from '@playwright/test'
import { launchApp, makeUserDataDir, removeUserDataDir, type RunningApp } from './helpers'

test('blocks direct outbound requests from the renderer', async () => {
  const userDataDir = makeUserDataDir()
  let runtime: RunningApp | null = null

  try {
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()

    const result = await page.evaluate(async () => {
      try {
        await fetch('https://example.com/', {
          method: 'GET',
          signal: AbortSignal.timeout(1500)
        })
        return 'allowed'
      } catch {
        return 'blocked'
      }
    })

    expect(result).toBe('blocked')
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})

test('denies permissions, inline scripts and unsafe popup/navigation targets', async () => {
  const userDataDir = makeUserDataDir()
  let runtime: RunningApp | null = null

  try {
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()

    const permissionState = await page.evaluate(async () => {
      const result = await navigator.permissions.query({ name: 'geolocation' })
      return result.state
    })
    expect(permissionState).toBe('denied')

    const inlineProbe = await page.evaluate(() => {
      const script = document.createElement('script')
      script.textContent = 'window.__biuInlineProbe = true'
      document.head.appendChild(script)
      script.remove()
      return (window as unknown as Record<string, unknown>).__biuInlineProbe ?? null
    })
    expect(inlineProbe).toBeNull()

    const windowsBefore = runtime.app.windows().length
    const popupResults = await page.evaluate(() =>
      ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,<h1>x</h1>'].map((url) => {
        try {
          return window.open(url, '_blank') === null
        } catch {
          return true
        }
      })
    )
    expect(popupResults).toEqual([true, true, true])
    await page.waitForTimeout(300)
    expect(runtime.app.windows().length).toBe(windowsBefore)

    const originalUrl = page.url()
    await page.evaluate(() => {
      window.location.href = 'http://biu-blocked-navigation.invalid/'
    })
    await page.waitForTimeout(500)
    expect(page.url()).toBe(originalUrl)
    // The blocked navigation can leave Playwright's navigation tracker pending, so
    // verify the rendered shell directly instead of using a locator.
    const shellRendered = await page.evaluate(
      () => document.querySelector('[data-testid="app-shell"]') !== null
    )
    expect(shellRendered).toBe(true)
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})
