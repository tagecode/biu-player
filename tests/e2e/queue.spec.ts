import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  launchApp,
  makeUserDataDir,
  removeUserDataDir,
  scanLibrary,
  writeSineWav,
  type RunningApp
} from './helpers'

async function addLibrary(page: Page, musicDir: string): Promise<void> {
  await page.evaluate(async (directory) => {
    await window.biu.library.addDirectories([directory])
  }, musicDir)
  const scan = await scanLibrary(page)
  expect(scan.phase).toBe('completed')
}

function queueTitles(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const queue = await window.biu.playback.getQueue()
    return queue.upNext.map((track) => track.title)
  })
}

test('queues, reorders, clears and plays tracks', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-queue-'))
  let runtime: RunningApp | null = null

  try {
    writeSineWav(join(musicDir, 'alpha.wav'), 1.5)
    writeSineWav(join(musicDir, 'beta.wav'), 1.5)
    writeSineWav(join(musicDir, 'gamma.wav'), 1.5)
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await addLibrary(page, musicDir)

    const tracks = await page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({
        sortBy: 'title',
        sortDirection: 'asc',
        limit: 10
      })
      return result.items.map((track) => ({ id: track.id, title: track.title }))
    })
    expect(tracks.map((track) => track.title)).toEqual(['alpha', 'beta', 'gamma'])
    const [alpha, beta, gamma] = tracks
    if (!alpha || !beta || !gamma) throw new Error('library fixture tracks were not created')

    await page.getByTestId(`track-row-${alpha.id}`).click()
    await expect(page.getByTestId('player-track-title')).toHaveText('alpha')
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('playing')

    await page.getByTestId(`track-row-${gamma.id}`).click({ button: 'right' })
    await expect(page.getByTestId('queue-action-add-to-queue')).toBeVisible()
    await page.getByTestId('queue-action-add-to-queue').click()
    await expect.poll(() => queueTitles(page)).toEqual(['gamma'])

    await page.getByTestId(`track-row-${beta.id}`).click({ button: 'right' })
    await expect(page.getByTestId('queue-action-play-next')).toBeVisible()
    await page.getByTestId('queue-action-play-next').click()
    await expect.poll(() => queueTitles(page)).toEqual(['beta', 'gamma'])
    await expect(page.getByTestId('player-queue-count')).toHaveText('2')

    await page.getByTestId('player-queue').click()
    await expect(page.getByTestId('queue-dialog')).toBeVisible()
    await expect(page.getByTestId('queue-item-0')).toContainText('beta')
    await expect(page.getByTestId('queue-item-1')).toContainText('gamma')

    await page.getByTestId('queue-move-up-1').click()
    await expect.poll(() => queueTitles(page)).toEqual(['gamma', 'beta'])
    await expect(page.getByTestId('queue-item-0')).toContainText('gamma')
    await page.getByTestId('queue-move-down-0').click()
    await expect.poll(() => queueTitles(page)).toEqual(['beta', 'gamma'])

    await page.getByTestId('queue-remove-1').click()
    await expect.poll(() => queueTitles(page)).toEqual(['beta'])
    await page.getByTestId('queue-clear').click()
    await expect.poll(() => queueTitles(page)).toEqual([])
    await expect(page.getByTestId('queue-empty')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('queue-dialog')).toBeHidden()

    await page.getByTestId('player-next').click()
    await expect(page.getByTestId('player-track-title')).toHaveText('beta')
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('playing')

    await page.getByTestId(`track-row-${alpha.id}`).click({ button: 'right' })
    await expect(page.getByTestId('queue-action-insert-now')).toBeVisible()
    await page.getByTestId('queue-action-insert-now').click()
    await expect(page.getByTestId('player-track-title')).toHaveText('alpha')
    await expect.poll(() => queueTitles(page)).toEqual([])
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})

test('persists the queue and playback mode across restarts', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-queue-persist-'))
  let runtime: RunningApp | null = null

  try {
    writeSineWav(join(musicDir, 'alpha.wav'), 1.0)
    writeSineWav(join(musicDir, 'beta.wav'), 1.0)
    writeSineWav(join(musicDir, 'gamma.wav'), 1.0)
    runtime = await launchApp(userDataDir)
    let page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await addLibrary(page, musicDir)
    const tracks = await page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({
        sortBy: 'title',
        sortDirection: 'asc',
        limit: 10
      })
      return result.items.map((track) => ({ id: track.id, title: track.title }))
    })
    const [alpha, beta, gamma] = tracks
    if (!alpha || !beta || !gamma) throw new Error('library fixture tracks were not created')

    await page.evaluate(
      async ([betaId, gammaId]) => {
        await window.biu.playback.setMode('repeat-all')
        await window.biu.playback.enqueue([betaId, gammaId], 'end')
      },
      [beta.id, gamma.id] as [number, number]
    )
    await expect.poll(() => queueTitles(page)).toEqual(['beta', 'gamma'])

    await runtime.app.close()
    runtime = null
    runtime = await launchApp(userDataDir)
    page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect.poll(() => queueTitles(page)).toEqual(['beta', 'gamma'])
    expect(
      await page.evaluate(async () => {
        const state = await window.biu.playback.getState()
        return { mode: state.mode, upNextLength: state.upNextLength }
      })
    ).toEqual({ mode: 'repeat-all', upNextLength: 2 })

    await page.getByTestId('player-queue').click()
    await expect(page.getByTestId('queue-item-0')).toContainText('beta')
    await expect(page.getByTestId('queue-item-1')).toContainText('gamma')
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})
