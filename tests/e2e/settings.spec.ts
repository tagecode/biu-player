import { expect, test } from '@playwright/test'
import { realpathSync } from 'node:fs'
import { launchApp, makeUserDataDir, removeUserDataDir, type RunningApp } from './helpers'

const SETTINGS_SECTIONS = [
  'general',
  'playback',
  'audio',
  'lyrics',
  'interface',
  'library',
  'data',
  'about'
]

test('navigates settings sections and exposes versions, licenses and effect badges', async () => {
  const userDataDir = makeUserDataDir()
  let runtime: RunningApp | null = null

  try {
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId('settings-open').click()
    await expect(page.getByTestId('settings-dialog')).toBeVisible()

    for (const section of SETTINGS_SECTIONS) {
      await page.getByTestId(`settings-nav-${section}`).click()
      await expect(page.getByTestId(`settings-nav-${section}`)).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByTestId(`settings-panel-${section}`)).toBeVisible()
    }

    await page.getByTestId('settings-nav-general').click()
    await expect(page.getByTestId('settings-effect-language')).toHaveText('立即生效')

    await page.getByTestId('settings-nav-data').click()
    await expect(page.getByTestId('settings-effect-data-directory')).toHaveText('重启后生效')

    await page.getByTestId('settings-nav-about').click()
    const info = await page.evaluate(() => window.biu.app.getInfo())
    await expect(page.getByTestId('settings-version')).toHaveText(info.version)
    await expect(page.getByTestId('settings-licenses')).toContainText('FFmpeg')
    await expect(page.getByTestId('settings-licenses')).toContainText('miniaudio')
    await expect(page.getByTestId('settings-licenses')).toContainText('chardet')
    await expect(page.getByTestId('settings-acknowledgements')).toHaveText('致谢')
    await expect(page.getByTestId('settings-acknowledgements-text')).toContainText('FFmpeg')
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})

test('restores default settings while keeping library folders and playlists', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = makeUserDataDir()
  let runtime: RunningApp | null = null

  try {
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()

    await page.evaluate(async (path) => {
      await window.biu.library.addDirectories([path])
      await window.biu.playlist.create('Keep me')
    }, musicDir)
    await expect
      .poll(async () =>
        page.evaluate(async () => (await window.biu.library.getDirectories()).length)
      )
      .toBe(1)

    await page.getByTestId('settings-open').click()
    await page.getByTestId('settings-language-en-US').click()
    await expect(page.getByTestId('nav-songs')).toHaveText('All Songs')

    await page.getByTestId('settings-nav-interface').click()
    await page.getByTestId('settings-theme-dark').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await page.getByTestId('settings-nav-playback').click()
    await page.getByTestId('settings-playback-mode').selectOption('repeat-one')
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.config.get()).playback.mode))
      .toBe('repeat-one')
    await page.evaluate(async () => {
      await window.biu.playback.setVolume(0.41)
      await window.biu.playback.setMuted(true)
    })

    await page.getByTestId('settings-nav-data').click()
    await page.getByTestId('settings-reset').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('confirm-dialog')).toBeHidden()

    const reset = await page.evaluate(async () => {
      const [config, directories, playlists] = await Promise.all([
        window.biu.config.get(),
        window.biu.library.getDirectories(),
        window.biu.playlist.list()
      ])
      return {
        theme: config.theme,
        language: config.language,
        showSidebar: config.layout.showSidebar,
        showLyrics: config.layout.showLyrics,
        sidebarWidth: config.layout.sidebarWidth,
        lyricsWidth: config.layout.lyricsWidth,
        mode: config.playback.mode,
        volume: config.playback.volume,
        muted: config.playback.muted,
        outputDeviceId: config.playback.outputDeviceId,
        alwaysOnTop: config.window.alwaysOnTop,
        closeToTray: config.window.closeToTray,
        syncEnabled: config.lyrics.syncEnabled,
        directories: directories.length,
        directoriesPath: directories[0]?.path,
        playlists: playlists.map((playlist) => playlist.name)
      }
    })

    expect(reset).toMatchObject({
      theme: 'light',
      language: 'zh-CN',
      showSidebar: true,
      showLyrics: true,
      sidebarWidth: 264,
      lyricsWidth: 340,
      mode: 'sequence',
      volume: 0.72,
      muted: false,
      outputDeviceId: null,
      alwaysOnTop: false,
      closeToTray: false,
      syncEnabled: true,
      directories: 1,
      directoriesPath: realpathSync.native(musicDir),
      playlists: ['Keep me']
    })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect(page.getByTestId('nav-songs')).toHaveText('全部音乐')
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    removeUserDataDir(musicDir)
  }
})
