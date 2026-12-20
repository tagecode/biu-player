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

function itemIds(page: Page): Promise<number[]> {
  return page
    .locator('[role="listitem"][data-testid^="playlist-item-"]')
    .evaluateAll((elements) =>
      elements.map((element) =>
        Number((element.getAttribute('data-testid') ?? '').replace('playlist-item-', ''))
      )
    )
}

async function addLibrary(page: Page, musicDir: string): Promise<void> {
  await page.evaluate(async (directory) => {
    await window.biu.library.addDirectories([directory])
  }, musicDir)
  const scan = await scanLibrary(page)
  expect(scan.phase).toBe('completed')
}

test('creates, edits, deletes and persists playlists', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-playlists-'))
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
    expect(tracks.map((track) => track.title)).toEqual(['alpha', 'beta', 'gamma'])

    await page.getByTestId('sidebar-create-playlist').click()
    await expect(page.getByTestId('playlist-name-dialog')).toBeVisible()
    await page.getByTestId('playlist-name-input').fill('夜读')
    await page.getByTestId('playlist-name-submit').click()
    await expect(page.getByTestId('playlist-name-dialog')).toBeHidden()
    await expect(page.getByTestId('playlist-title')).toHaveText('夜读')

    let playlists = await page.evaluate(async () => window.biu.playlist.list())
    expect(playlists.map((playlist) => playlist.name)).toEqual(['夜读'])
    const original = playlists[0]
    if (!original) throw new Error('original playlist was not created')

    await page.getByTestId('playlist-add-tracks').click()
    await expect(page.getByTestId('playlist-add-tracks-dialog')).toBeVisible()
    for (const track of tracks.slice(0, 2)) {
      await page.getByTestId(`playlist-picker-track-${track.id}`).click()
    }
    await page.getByTestId('playlist-picker-add').click()
    await expect(page.getByTestId('playlist-picker-result')).toBeVisible()
    await expect
      .poll(async () =>
        page.evaluate(async (playlistId) => {
          const result = await window.biu.playlist.getItems({ playlistId, limit: 20 })
          return result.items.length
        }, original.id)
      )
      .toBe(2)
    await page.getByTestId('playlist-picker-close').click()
    await expect(page.getByTestId('playlist-add-tracks-dialog')).toBeHidden()
    await expect.poll(() => itemIds(page)).toHaveLength(2)

    await page.getByTestId('playlist-rename').click()
    await page.getByTestId('playlist-name-input').fill('夜读 II')
    await page.getByTestId('playlist-name-submit').click()
    await expect(page.getByTestId('playlist-title')).toHaveText('夜读 II')
    await expect
      .poll(async () =>
        page.evaluate(async () => (await window.biu.playlist.list()).map((item) => item.name))
      )
      .toEqual(['夜读 II'])

    await page.getByTestId('playlist-duplicate').click()
    await expect(page.getByTestId('playlist-name-input')).toHaveValue('夜读 II 副本')
    await page.getByTestId('playlist-name-input').fill('夜读副本')
    await page.getByTestId('playlist-name-submit').click()
    await expect
      .poll(async () =>
        page.evaluate(async () => (await window.biu.playlist.list()).map((item) => item.name))
      )
      .toEqual(['夜读 II', '夜读副本'])
    playlists = await page.evaluate(async () => window.biu.playlist.list())
    const copy = playlists.find((playlist) => playlist.name === '夜读副本')
    if (!copy) throw new Error('copied playlist was not created')
    expect(copy.trackCount).toBe(2)

    await page.getByTestId('nav-songs').click()
    await expect(page.getByTestId('playlist-panel')).toHaveCount(0)
    await expect(page.getByTestId('nav-songs')).toHaveAttribute('aria-current', 'page')
    await page.getByTestId(`sidebar-playlist-${original.id}`).click()
    await expect(page.getByTestId('playlist-panel')).toBeVisible()
    await expect(page.getByTestId('playlist-title')).toHaveText('夜读 II')

    await page.getByTestId('playlist-delete').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('playlist-panel')).toHaveCount(0)
    await expect
      .poll(async () =>
        page.evaluate(async () => (await window.biu.playlist.list()).map((item) => item.name))
      )
      .toEqual(['夜读副本'])

    await runtime.app.close()
    runtime = null
    runtime = await launchApp(userDataDir)
    page = runtime.page
    await expect(page.getByTestId(`sidebar-playlist-${copy.id}`)).toBeVisible()
    await page.getByTestId(`sidebar-playlist-${copy.id}`).click()
    await expect(page.getByTestId('playlist-title')).toHaveText('夜读副本')
    await expect.poll(() => itemIds(page)).toHaveLength(2)
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})

test('plays a playlist using the current visible sort order', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-playlist-play-'))
  let runtime: RunningApp | null = null

  try {
    writeSineWav(join(musicDir, 'alpha.wav'), 3.0)
    writeSineWav(join(musicDir, 'beta.wav'), 3.0)
    writeSineWav(join(musicDir, 'gamma.wav'), 3.0)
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

    const playlist = await page.evaluate(
      async (trackIds) => {
        const created = await window.biu.playlist.create('播放顺序')
        await window.biu.playlist.addTrackIds(created.id, trackIds)
        return created
      },
      [tracks[2].id, tracks[1].id, tracks[0].id]
    )
    const titleByItemId = await page.evaluate(async (playlistId) => {
      const result = await window.biu.playlist.getItems({
        playlistId,
        sortBy: 'manual',
        limit: 20
      })
      return Object.fromEntries(result.items.map((item) => [item.itemId, item.track.title]))
    }, playlist.id)
    const orderedIds = await page.evaluate(async (playlistId) => {
      const asc = await window.biu.playlist.getItems({
        playlistId,
        sortBy: 'title',
        sortDirection: 'asc',
        limit: 20
      })
      const desc = await window.biu.playlist.getItems({
        playlistId,
        sortBy: 'title',
        sortDirection: 'desc',
        limit: 20
      })
      return {
        asc: asc.items.map((item) => item.itemId),
        desc: desc.items.map((item) => item.itemId)
      }
    }, playlist.id)

    await page.getByTestId(`sidebar-playlist-${playlist.id}`).click()
    await expect(page.getByTestId('playlist-panel')).toBeVisible()
    await page.getByTestId('playlist-sort').selectOption('title')
    await expect
      .poll(async () => {
        const ids = await itemIds(page)
        return (
          ids.join(',') === orderedIds.asc.join(',') || ids.join(',') === orderedIds.desc.join(',')
        )
      })
      .toBe(true)

    const visibleOrder = await itemIds(page)
    const [firstItemId, secondItemId, thirdItemId] = visibleOrder
    if (firstItemId === undefined || secondItemId === undefined || thirdItemId === undefined) {
      throw new Error('sorted playlist rows were not visible')
    }
    expect(secondItemId).not.toBe(firstItemId)

    await page.getByTestId(`playlist-play-${secondItemId}`).click()
    const expectedCurrent = titleByItemId[secondItemId]
    const expectedNext = titleByItemId[thirdItemId]
    if (!expectedCurrent || !expectedNext) throw new Error('playlist titles were not loaded')
    await expect(page.getByTestId('player-track-title')).toHaveText(expectedCurrent)
    expect(
      await page.evaluate(async () => {
        const state = await window.biu.playback.getState()
        return { queueLength: state.queueLength, queueIndex: state.queueIndex }
      })
    ).toEqual({ queueLength: 3, queueIndex: 1 })

    await page.getByTestId('player-next').click()
    await expect(page.getByTestId('player-track-title')).toHaveText(expectedNext)
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})

test('sorts, searches, drags, removes and restores playlist tracks', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-playlist-edit-'))
  let runtime: RunningApp | null = null

  try {
    writeSineWav(join(musicDir, 'alpha.wav'), 1.0)
    writeSineWav(join(musicDir, 'beta.wav'), 1.0)
    writeSineWav(join(musicDir, 'gamma.wav'), 1.0)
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

    const playlist = await page.evaluate(
      async (trackIds) => {
        const created = await window.biu.playlist.create('顺序')
        await window.biu.playlist.addTrackIds(created.id, trackIds)
        return created
      },
      [tracks[2].id, tracks[1].id, tracks[0].id]
    )

    await page.getByTestId(`sidebar-playlist-${playlist.id}`).click()
    await expect(page.getByTestId('playlist-panel')).toBeVisible()
    await expect.poll(() => itemIds(page)).toHaveLength(3)

    await page.getByTestId('playlist-sort').selectOption('title')
    const ascending = await page.evaluate(async (playlistId) => {
      const result = await window.biu.playlist.getItems({
        playlistId,
        sortBy: 'title',
        sortDirection: 'asc'
      })
      return result.items.map((item) => item.itemId)
    }, playlist.id)
    await expect.poll(() => itemIds(page)).toEqual(ascending)

    await page.getByTestId('playlist-sort-direction').click()
    const descending = await page.evaluate(async (playlistId) => {
      const result = await window.biu.playlist.getItems({
        playlistId,
        sortBy: 'title',
        sortDirection: 'desc'
      })
      return result.items.map((item) => item.itemId)
    }, playlist.id)
    await expect.poll(() => itemIds(page)).toEqual(descending)

    const betaItem = await page.evaluate(async (playlistId) => {
      const result = await window.biu.playlist.getItems({ playlistId })
      return result.items.find((item) => item.track.title === 'beta')?.itemId ?? null
    }, playlist.id)
    if (betaItem === null) throw new Error('beta item was not found')
    await page.getByTestId('playlist-search').fill('beta')
    await expect.poll(() => itemIds(page)).toEqual([betaItem])
    await page.getByTestId('playlist-search').fill('')
    await expect.poll(() => itemIds(page)).toHaveLength(3)

    await page.getByTestId('playlist-sort').selectOption('manual')
    const manual = await page.evaluate(async (playlistId) => {
      const result = await window.biu.playlist.getItems({ playlistId, sortBy: 'manual' })
      return result.items.map((item) => item.itemId)
    }, playlist.id)
    expect(manual).toHaveLength(3)
    await expect.poll(() => itemIds(page)).toEqual(manual)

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
    await expect.poll(() => itemIds(page)).toEqual([secondItem, thirdItem, firstItem])

    await page.getByTestId(`playlist-item-checkbox-${secondItem}`).check()
    await page.getByTestId(`playlist-item-checkbox-${thirdItem}`).check()
    await page.getByTestId('playlist-remove-selected').click()
    await expect.poll(() => itemIds(page)).toEqual([firstItem])
    await expect(page.getByTestId('playlist-undo-bar')).toBeVisible()
    await page.getByTestId('playlist-undo-remove').click()
    await expect.poll(() => itemIds(page)).toHaveLength(3)
    await expect(page.getByTestId('playlist-undo-bar')).toHaveCount(0)
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})
