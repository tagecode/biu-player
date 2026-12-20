import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { ScanProgress } from '../../src/shared/library'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface RunningApp {
  app: ElectronApplication
  page: Page
  userDataDir: string
}

const require = createRequire(join(process.cwd(), 'package.json'))
const electronExecutable = require('electron') as string

export function makeUserDataDir(): string {
  return mkdtempSync(join(tmpdir(), 'biu-player-e2e-'))
}

export async function launchApp(userDataDir: string): Promise<RunningApp> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  delete env.ELECTRON_RUN_AS_NODE
  env.BIU_E2E = '1'
  env.BIU_USER_DATA_DIR = userDataDir
  env.BIU_AUDIO_NULL = '1'
  env.BIU_AUDIO_LOG = 'silent'

  const args = process.env.BIU_E2E_NO_SANDBOX === '1' ? ['--no-sandbox'] : []
  const app = await electron.launch({
    executablePath: electronExecutable,
    args: [...args, process.cwd()],
    env
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')

  return { app, page, userDataDir }
}

export function removeUserDataDir(userDataDir: string): void {
  rmSync(userDataDir, { recursive: true, force: true })
}

export function writeSineWav(path: string, seconds = 2, sampleRate = 44100, channels = 2): void {
  const frameCount = sampleRate * seconds
  const dataSize = frameCount * channels * 2
  const buffer = Buffer.alloc(44 + dataSize)

  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * channels * 2, 28)
  buffer.writeUInt16LE(channels * 2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)

  for (let frame = 0; frame < frameCount; frame++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * frame) / sampleRate) * 0.2 * 32767)
    for (let channel = 0; channel < channels; channel++) {
      buffer.writeInt16LE(sample, 44 + (frame * channels + channel) * 2)
    }
  }

  writeFileSync(path, buffer)
}

export async function waitForScan(page: Page, timeoutMs = 15_000): Promise<ScanProgress> {
  return page.evaluate(async (timeout) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const progress = await window.biu.library.getProgress()
      if (
        progress.phase === 'completed' ||
        progress.phase === 'error' ||
        progress.phase === 'cancelled'
      ) {
        return progress
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error('Timed out waiting for library scan')
  }, timeoutMs)
}

export async function scanLibrary(page: Page): Promise<ScanProgress> {
  await page.evaluate(async () => {
    await window.biu.library.startScan()
  })
  return waitForScan(page)
}
