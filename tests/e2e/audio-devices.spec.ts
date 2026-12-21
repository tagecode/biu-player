import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { launchApp, makeUserDataDir, removeUserDataDir, scanLibrary, writeSineWav } from './helpers'

test('selects and persists the output device', async () => {
  const userDataDir = makeUserDataDir()
  let runtime: Awaited<ReturnType<typeof launchApp>> | null = null

  try {
    runtime = await launchApp(userDataDir)
    await expect(runtime.page.getByTestId('app-shell')).toBeVisible()
    await runtime.page.getByTestId('settings-open').click()
    await runtime.page.getByTestId('settings-nav-audio').click()

    const select = runtime.page.getByTestId('settings-output-device')
    await expect(select).toBeEnabled()
    await expect(select.locator('option')).toHaveCount(3)

    await select.selectOption('null-alt')
    await expect
      .poll(async () =>
        runtime!.page.evaluate(async () => (await window.biu.config.get()).playback.outputDeviceId)
      )
      .toBe('null-alt')
    await expect(select).toHaveValue('null-alt')

    await runtime.app.close()
    runtime = await launchApp(userDataDir)
    await expect(runtime.page.getByTestId('app-shell')).toBeVisible()
    await runtime.page.getByTestId('settings-open').click()
    await runtime.page.getByTestId('settings-nav-audio').click()

    const restartedSelect = runtime.page.getByTestId('settings-output-device')
    await expect(restartedSelect).toBeEnabled()
    await expect(restartedSelect).toHaveValue('null-alt')
    await expect
      .poll(async () =>
        runtime!.page.evaluate(
          async () => (await window.biu.playback.getState()).output?.selectedDeviceId
        )
      )
      .toBe('null-alt')
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})

test('switches the output device while playing without interrupting playback', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = makeUserDataDir()
  let runtime: Awaited<ReturnType<typeof launchApp>> | null = null

  try {
    writeSineWav(join(musicDir, 'device-switch.wav'), 4)
    runtime = await launchApp(userDataDir)
    await expect(runtime.page.getByTestId('app-shell')).toBeVisible()

    await runtime.page.evaluate(async (path) => {
      await window.biu.library.addDirectories([path])
    }, musicDir)
    await scanLibrary(runtime.page)

    const trackId = await runtime.page.evaluate(async () => {
      const tracks = await window.biu.library.queryTracks({ search: 'device-switch' })
      return tracks.items[0].id
    })
    await runtime.page.evaluate(async (id) => {
      await window.biu.playback.playTrack(id)
    }, trackId)
    await expect
      .poll(async () =>
        runtime!.page.evaluate(async () => (await window.biu.playback.getState()).status)
      )
      .toBe('playing')

    await runtime.page.getByTestId('settings-open').click()
    await runtime.page.getByTestId('settings-nav-audio').click()
    const select = runtime.page.getByTestId('settings-output-device')
    await expect(select).toBeEnabled()
    await select.selectOption('null-alt')

    await expect
      .poll(async () =>
        runtime!.page.evaluate(async () => (await window.biu.playback.getState()).status)
      )
      .toBe('playing')
    const state = await runtime.page.evaluate(async () => await window.biu.playback.getState())
    expect(state.positionMs).toBeGreaterThan(0)
    expect(state.track?.title).toBe('device-switch')

    await runtime.page.evaluate(async () => {
      await window.biu.playback.getDevices()
    })
    await expect
      .poll(async () =>
        runtime!.page.evaluate(
          async () => (await window.biu.playback.getState()).output?.selectedDeviceId
        )
      )
      .toBe('null-alt')
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    removeUserDataDir(musicDir)
  }
})
