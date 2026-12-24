import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  createAppEnv,
  electronExecutable,
  launchApp,
  makeUserDataDir,
  removeUserDataDir,
  writeSineWav,
  type RunningApp
} from './helpers'

async function waitForExit(child: ChildProcess, timeoutMs = 20_000): Promise<number | null> {
  let timer: NodeJS.Timeout | undefined
  try {
    const [code] = await Promise.race([
      once(child, 'exit') as Promise<[number | null, NodeJS.Signals | null]>,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Second instance did not exit')), timeoutMs)
      })
    ])
    return code
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function spawnSecondInstance(userDataDir: string, args: string[]): ChildProcess {
  const sandboxArgs = process.env.BIU_E2E_NO_SANDBOX === '1' ? ['--no-sandbox'] : []
  const packagedExecutable = process.env.BIU_E2E_EXECUTABLE?.trim()
  if (packagedExecutable) {
    return spawn(packagedExecutable, [...sandboxArgs, ...args], {
      env: createAppEnv(userDataDir),
      stdio: 'ignore'
    })
  }
  return spawn(electronExecutable, [...sandboxArgs, process.cwd(), ...args], {
    env: createAppEnv(userDataDir),
    stdio: 'ignore'
  })
}

test('forwards a file from a second instance and starts playback', async () => {
  const userDataDir = makeUserDataDir()
  const fixtureDir = mkdtempSync(join(tmpdir(), 'biu-open-'))
  const filePath = join(fixtureDir, 'open-track.wav')
  writeSineWav(filePath, 10)
  const resolvedPath = realpathSync.native(filePath)
  let runtime: RunningApp | null = null
  let second: ChildProcess | null = null

  try {
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(page.getByTestId('import-music-files')).toBeVisible()

    second = spawnSecondInstance(userDataDir, [filePath])
    expect(await waitForExit(second)).toBe(0)

    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            const state = await window.biu.playback.getState()
            return { status: state.status, path: state.track?.path ?? null }
          }),
        { timeout: 20_000 }
      )
      .toMatchObject({ status: 'playing', path: resolvedPath })

    const importedPaths = await page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({ limit: 10 })
      return result.items.map((track) => track.path)
    })
    expect(importedPaths).toContain(resolvedPath)
  } finally {
    if (second && second.exitCode === null) second.kill()
    if (runtime) await runtime.app.close().catch(() => undefined)
    rmSync(fixtureDir, { recursive: true, force: true })
    removeUserDataDir(userDataDir)
  }
})

test('enqueues a file forwarded with --enqueue', async () => {
  const userDataDir = makeUserDataDir()
  const fixtureDir = mkdtempSync(join(tmpdir(), 'biu-open-'))
  const filePath = join(fixtureDir, 'queued-track.wav')
  writeSineWav(filePath, 5)
  let runtime: RunningApp | null = null
  let second: ChildProcess | null = null

  try {
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()

    second = spawnSecondInstance(userDataDir, ['--enqueue', filePath])
    expect(await waitForExit(second)).toBe(0)

    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            const state = await window.biu.playback.getState()
            return { status: state.status, upNextLength: state.upNextLength }
          }),
        { timeout: 20_000 }
      )
      .toMatchObject({ status: 'idle', upNextLength: 1 })
  } finally {
    if (second && second.exitCode === null) second.kill()
    if (runtime) await runtime.app.close().catch(() => undefined)
    rmSync(fixtureDir, { recursive: true, force: true })
    removeUserDataDir(userDataDir)
  }
})
