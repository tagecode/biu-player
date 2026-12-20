import { expect, test } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

test('skips a track that becomes unreadable after scanning', async () => {
  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-player-resilience-'))
  let runtime: RunningApp | null = null

  try {
    const badPath = join(musicDir, 'bad.wav')
    writeSineWav(badPath, 1.0)
    writeSineWav(join(musicDir, 'good.wav'), 1.0)
    runtime = await launchApp(userDataDir)
    const { page } = runtime
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
    }, musicDir)
    const scan = await scanLibrary(page)
    expect(scan).toMatchObject({ phase: 'completed', tracksFound: 2 })

    await page.evaluate(() => {
      const target = window as unknown as {
        __biuPlaybackEvents: Array<{ status: string; code: string | null; title: string | null }>
      }
      target.__biuPlaybackEvents = []
      window.biu.playback.onStateChanged((state) => {
        target.__biuPlaybackEvents.push({
          status: state.status,
          code: state.error?.code ?? null,
          title: state.track?.title ?? null
        })
      })
    })

    writeFileSync(badPath, Buffer.from('this is not an audio file'))
    const badId = await page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({ sortBy: 'title', sortDirection: 'asc' })
      return result.items.find((track) => track.title === 'bad')?.id ?? null
    })
    expect(badId).not.toBeNull()
    if (badId === null) throw new Error('bad track was not imported')

    await page.evaluate(async (trackId) => {
      await window.biu.playback.playTrack(trackId, { sortBy: 'title', sortDirection: 'asc' })
    }, badId)

    await expect
      .poll(async () =>
        page.evaluate(async () => {
          const state = await window.biu.playback.getState()
          return `${state.status}:${state.track?.title ?? ''}`
        })
      )
      .toBe('playing:good')

    const events = await page.evaluate(
      () =>
        (
          window as unknown as {
            __biuPlaybackEvents: Array<{ status: string; code: string | null }>
          }
        ).__biuPlaybackEvents
    )
    expect(events.some((event) => event.status === 'error' && event.code)).toBe(true)
    expect(events.at(-1)?.status).toBe('playing')
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})
