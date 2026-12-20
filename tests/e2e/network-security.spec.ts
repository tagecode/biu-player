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
