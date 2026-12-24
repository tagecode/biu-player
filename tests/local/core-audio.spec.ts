import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import {
  launchApp,
  makeUserDataDir,
  removeUserDataDir,
  scanLibrary,
  writeSineWav
} from '../e2e/helpers'

test.describe('local CoreAudio output', () => {
  test.skip(process.platform !== 'darwin', 'requires macOS CoreAudio')

  test('plays through a non-default CoreAudio device and restores it after restart', async () => {
    const userDataDir = makeUserDataDir()
    const musicDir = makeUserDataDir()
    let runtime: Awaited<ReturnType<typeof launchApp>> | null = null

    try {
      writeSineWav(join(musicDir, 'core-audio.wav'), 4)
      runtime = await launchApp(userDataDir, { audioNull: false })
      await expect(runtime.page.getByTestId('app-shell')).toBeVisible()

      const devices = await runtime.page.evaluate(() => window.biu.playback.getDevices())
      expect(devices.backend).toBe('miniaudio')
      const chosen = devices.devices.find((device) => !device.isDefault)
      test.skip(!chosen, 'requires at least one non-default output device')
      if (!chosen) return

      await runtime.page.evaluate((id) => window.biu.playback.selectDevice(id), chosen.id)
      await expect
        .poll(async () =>
          runtime!.page.evaluate(
            async () => (await window.biu.playback.getState()).output?.selectedDeviceId
          )
        )
        .toBe(chosen.id)

      await runtime.page.evaluate((path) => window.biu.library.addDirectories([path]), musicDir)
      await scanLibrary(runtime.page)
      const trackId = await runtime.page.evaluate(async () => {
        const tracks = await window.biu.library.queryTracks({ search: 'core-audio' })
        return tracks.items[0]?.id ?? null
      })
      expect(trackId).not.toBeNull()
      if (trackId === null) return

      await runtime.page.evaluate((id) => window.biu.playback.playTrack(id), trackId)
      await expect
        .poll(async () =>
          runtime!.page.evaluate(async () => (await window.biu.playback.getState()).status)
        )
        .toBe('playing')
      await expect
        .poll(async () =>
          runtime!.page.evaluate(async () => (await window.biu.playback.getState()).positionMs)
        )
        .toBeGreaterThan(0)

      const state = await runtime.page.evaluate(() => window.biu.playback.getState())
      expect(state.output?.selectedDeviceId).toBe(chosen.id)
      expect(state.output?.deviceName).toBe(chosen.name)

      const afterPlay = await runtime.page.evaluate(() => window.biu.playback.getDevices())
      expect(afterPlay.currentDeviceId).toBe(chosen.id)
      const config = await runtime.page.evaluate(() => window.biu.config.get())
      expect(config.playback.outputDeviceId).toBe(chosen.id)

      await runtime.app.close()
      runtime = await launchApp(userDataDir, { audioNull: false })
      await expect(runtime.page.getByTestId('app-shell')).toBeVisible()
      const restarted = await runtime.page.evaluate(() => window.biu.playback.getDevices())
      expect(restarted.currentDeviceId).toBe(chosen.id)
    } finally {
      if (runtime) await runtime.app.close().catch(() => undefined)
      removeUserDataDir(userDataDir)
      removeUserDataDir(musicDir)
    }
  })
})
