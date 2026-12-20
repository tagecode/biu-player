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

const TRACK_SECONDS = 0.9

async function addLibrary(page: Page, musicDir: string): Promise<void> {
  await page.evaluate(async (directory) => {
    await window.biu.library.addDirectories([directory])
  }, musicDir)
  const scan = await scanLibrary(page)
  expect(scan.phase).toBe('completed')
}

async function loadTracks(page: Page): Promise<Array<{ id: number; title: string }>> {
  return page.evaluate(async () => {
    const result = await window.biu.library.queryTracks({
      sortBy: 'title',
      sortDirection: 'asc',
      limit: 10
    })
    return result.items.map((track) => ({ id: track.id, title: track.title }))
  })
}

async function currentTitle(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const state = await window.biu.playback.getState()
    return state.track?.title ?? null
  })
}

async function waitForTitle(page: Page, expected: string, timeoutMs = 8_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if ((await currentTitle(page)) === expected) return
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for track "${expected}"`)
    }
    await page.waitForTimeout(50)
  }
}

test('advances in sequence, wraps in repeat-all, and prioritizes the queue in repeat-one', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-modes-'))
  let runtime: RunningApp | null = null

  try {
    writeSineWav(join(musicDir, 'alpha.wav'), TRACK_SECONDS)
    writeSineWav(join(musicDir, 'beta.wav'), TRACK_SECONDS)
    writeSineWav(join(musicDir, 'gamma.wav'), TRACK_SECONDS)
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await addLibrary(page, musicDir)
    const tracks = await loadTracks(page)
    expect(tracks.map((track) => track.title)).toEqual(['alpha', 'beta', 'gamma'])
    const [alpha, beta] = tracks
    if (!alpha || !beta) throw new Error('library fixture tracks were not created')
    const query = { sortBy: 'title' as const, sortDirection: 'asc' as const }

    await page.evaluate(
      async ({ id, query: playbackQuery }) => {
        await window.biu.playback.playTrack(id, playbackQuery)
      },
      { id: alpha.id, query }
    )
    await waitForTitle(page, 'beta')

    await page.evaluate(async () => {
      await window.biu.playback.setMode('repeat-all')
    })
    await page.evaluate(
      async ({ id, query: playbackQuery }) => {
        await window.biu.playback.playTrack(id, playbackQuery)
      },
      { id: tracks[2]?.id ?? alpha.id, query }
    )
    await waitForTitle(page, 'alpha')

    await page.evaluate(
      async ({ id, queueId, query: playbackQuery }) => {
        await window.biu.playback.setMode('repeat-one')
        await window.biu.playback.playTrack(id, playbackQuery)
        await window.biu.playback.enqueue([queueId], 'next')
      },
      { id: alpha.id, queueId: beta.id, query }
    )
    await waitForTitle(page, 'beta')
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})

test('loops one track and cycles the base queue in shuffle mode', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-modes-loop-'))
  let runtime: RunningApp | null = null

  try {
    writeSineWav(join(musicDir, 'alpha.wav'), TRACK_SECONDS)
    writeSineWav(join(musicDir, 'beta.wav'), TRACK_SECONDS)
    writeSineWav(join(musicDir, 'gamma.wav'), TRACK_SECONDS)
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await addLibrary(page, musicDir)
    const tracks = await loadTracks(page)
    const [alpha] = tracks
    if (!alpha) throw new Error('library fixture tracks were not created')
    const query = { sortBy: 'title' as const, sortDirection: 'asc' as const }

    await page.evaluate(
      async ({ id, query: playbackQuery }) => {
        await window.biu.playback.setMode('repeat-one')
        await window.biu.playback.playTrack(id, playbackQuery)
      },
      { id: alpha.id, query }
    )
    await expect
      .poll(async () => page.evaluate(async () => (await window.biu.playback.getState()).status))
      .toBe('playing')

    let lastPosition = -1
    let sawRestart = false
    const deadline = Date.now() + 2_800
    while (Date.now() < deadline) {
      const position = await page.evaluate(async () => {
        const state = await window.biu.playback.getState()
        return { position: state.positionMs, status: state.status }
      })
      if (
        position.status === 'playing' &&
        lastPosition >= 0 &&
        position.position < lastPosition - 100
      ) {
        sawRestart = true
        break
      }
      lastPosition = position.position
      await page.waitForTimeout(40)
    }
    expect(sawRestart).toBe(true)

    await page.evaluate(
      async ({ id, query: playbackQuery }) => {
        await window.biu.playback.setMode('shuffle')
        await window.biu.playback.playTrack(id, playbackQuery)
      },
      { id: alpha.id, query }
    )
    const sequence: string[] = []
    for (let index = 0; index < 3; index += 1) {
      const title = await page.evaluate(async () => {
        const state = await window.biu.playback.next()
        return state.track?.title ?? null
      })
      if (title) sequence.push(title)
    }
    expect(new Set(sequence)).toEqual(new Set(['alpha', 'beta', 'gamma']))
    expect(sequence).toHaveLength(3)
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})
