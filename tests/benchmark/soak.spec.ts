import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { arch, cpus, release, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import {
  launchApp,
  makeUserDataDir,
  removeUserDataDir,
  scanLibrary,
  seedLibrary,
  writeSineWav,
  type RunningApp
} from '../e2e/helpers'

interface EngineMetrics {
  cpuPercent: number | null
  rssMb: number | null
  processes: number
}

interface ElectronMetrics {
  totalCpuPercent: number
  totalMemoryMb: number
  processes: Array<{ type: string; cpuPercent: number; memoryMb: number }>
}

interface SoakSample {
  sample: number
  elapsedSeconds: number
  capturedAt: string
  playbackStatus: string
  positionMs: number
  electron: ElectronMetrics
  engine: EngineMetrics
}

function readEngineMetrics(): EngineMetrics {
  if (process.platform === 'win32') {
    return { cpuPercent: null, rssMb: null, processes: 0 }
  }

  try {
    const output = execFileSync('ps', ['-axo', 'pcpu=,rss=,command='], { encoding: 'utf8' })
    const rows = output
      .split('\n')
      .filter((line) => line.includes('biu-audio-engine'))
      .map((line) => line.trim().match(/^([\d.]+)\s+(\d+)\s+(.*)$/))
      .filter((match): match is RegExpMatchArray => match !== null)

    if (rows.length === 0) {
      return { cpuPercent: null, rssMb: null, processes: 0 }
    }

    return {
      cpuPercent: rows.reduce((sum, match) => sum + Number.parseFloat(match[1]!), 0),
      rssMb: rows.reduce((sum, match) => sum + Number.parseInt(match[2]!, 10), 0) / 1024,
      processes: rows.length
    }
  } catch {
    return { cpuPercent: null, rssMb: null, processes: 0 }
  }
}

async function readElectronMetrics(app: RunningApp['app']): Promise<ElectronMetrics> {
  return app.evaluate(({ app: electronApp }) => {
    const entries = electronApp.getAppMetrics().map((metric) => ({
      type: metric.type,
      cpuPercent: metric.cpu.percentCPUUsage,
      memoryMb: metric.memory.workingSetSize / 1024
    }))

    return {
      totalCpuPercent: entries.reduce((sum, entry) => sum + entry.cpuPercent, 0),
      totalMemoryMb: entries.reduce((sum, entry) => sum + entry.memoryMb, 0),
      processes: entries
    }
  })
}

function numberFromEnvironment(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined) return fallback
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : fallback
}

test('runs the long-duration stability soak', async () => {
  const durationSeconds = numberFromEnvironment('BIU_SOAK_SECONDS', 8 * 60 * 60)
  const sampleIntervalSeconds = Math.min(
    durationSeconds,
    numberFromEnvironment('BIU_SOAK_SAMPLE_SECONDS', 60)
  )
  test.setTimeout(0)

  const userDataDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-soak-music-'))
  let currentApp: RunningApp['app'] | null = null

  try {
    seedLibrary(userDataDir, 20_000)
    writeSineWav(join(musicDir, 'soak-tone.wav'), 30)

    const started = await launchApp(userDataDir)
    currentApp = started.app
    const { page } = started
    await page.getByTestId('app-shell').waitFor({ timeout: 30_000 })
    await page.getByTestId('track-row-1').waitFor({ timeout: 60_000 })

    await page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
    }, musicDir)
    await scanLibrary(page)

    const trackId = await page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({ search: 'soak-tone', limit: 1 })
      return result.items[0]?.id ?? null
    })
    if (trackId === null) throw new Error('The soak audio fixture was not imported')

    await page.evaluate(async (id) => {
      await window.biu.playback.setMode('repeat-one')
      await window.biu.playback.playTrackIds([id])
    }, trackId)
    await expect
      .poll(async () =>
        page.evaluate(() => window.biu.playback.getState().then((state) => state.status))
      )
      .toBe('playing')

    const environmentInfo = await started.app.evaluate(({ app: electronApp }) => ({
      appVersion: electronApp.getVersion(),
      electronVersion: process.versions.electron ?? null
    }))

    const outputDir = join('docs', 'benchmarks')
    mkdirSync(outputDir, { recursive: true })
    const outputBase = join(outputDir, `soak-${process.platform}-${process.arch}`)
    const jsonlPath = `${outputBase}.jsonl`
    const summaryPath = `${outputBase}.json`
    writeFileSync(jsonlPath, '')

    const samples: SoakSample[] = []
    const runStartedAt = performance.now()
    const runStartedIso = new Date().toISOString()
    let nextSampleAt = 0

    while (performance.now() - runStartedAt < durationSeconds * 1000) {
      const elapsedSeconds = (performance.now() - runStartedAt) / 1000
      const electron = await readElectronMetrics(started.app)
      const engine = readEngineMetrics()
      const playback = await page.evaluate(() => window.biu.playback.getState())
      if (playback.status !== 'playing') {
        await page.waitForTimeout(3_000)
      }
      const settled = await page.evaluate(() => window.biu.playback.getState())
      if (settled.status !== 'playing') {
        throw new Error(`Soak playback left the playing state: ${settled.status}`)
      }

      const sample: SoakSample = {
        sample: samples.length,
        elapsedSeconds: Math.round(elapsedSeconds),
        capturedAt: new Date().toISOString(),
        playbackStatus: settled.status,
        positionMs: settled.positionMs,
        electron,
        engine
      }
      samples.push(sample)
      appendFileSync(jsonlPath, `${JSON.stringify(sample)}\n`)

      if (samples.length % 20 === 0) {
        await page.evaluate(async () => {
          const result = await window.biu.library.queryTracks({
            search: 'Track 019999',
            limit: 50
          })
          return result.total
        })
        await page.getByTestId('main-scroll').evaluate((element) => {
          element.scrollTop = element.scrollHeight
        })
        await page.getByTestId('main-scroll').evaluate((element) => {
          element.scrollTop = 0
        })
      }

      const now = performance.now() - runStartedAt
      nextSampleAt += sampleIntervalSeconds * 1000
      const sleepMs = Math.max(0, nextSampleAt - now)
      await page.waitForTimeout(Math.min(sleepMs, 60 * 60 * 1000))
    }

    const final = await page.evaluate(() => window.biu.playback.getState())
    const totalElapsedSeconds = (performance.now() - runStartedAt) / 1000
    const initial = samples[1] ?? samples[0] ?? null
    const finalSample = samples[samples.length - 1] ?? null
    const memoryValues = samples.map((sample) => sample.electron.totalMemoryMb)
    const peakMemoryMb = memoryValues.length > 0 ? Math.max(...memoryValues) : 0

    const summary = {
      generatedAt: new Date().toISOString(),
      startedAt: runStartedIso,
      durationSeconds: Math.round(totalElapsedSeconds),
      requestedDurationSeconds: durationSeconds,
      sampleIntervalSeconds,
      finalPlaybackStatus: final.status,
      platform: process.platform,
      arch: arch(),
      environment: {
        osRelease: release(),
        cpuModel: cpus()[0]?.model ?? 'unknown',
        logicalCpus: cpus().length,
        totalMemoryMb: Math.round(totalmem() / 1024 / 1024),
        nodeVersion: process.version,
        electronVersion: environmentInfo.electronVersion,
        appVersion: environmentInfo.appVersion,
        audioBackend: 'null'
      },
      samples: samples.length,
      initial: initial
        ? {
            electronMemoryMb: initial.electron.totalMemoryMb,
            engineRssMb: initial.engine.rssMb
          }
        : null,
      final: finalSample
        ? {
            electronMemoryMb: finalSample.electron.totalMemoryMb,
            engineRssMb: finalSample.engine.rssMb
          }
        : null,
      peakElectronMemoryMb: peakMemoryMb
    }

    writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`)
    console.info(`[soak] wrote ${summaryPath}`)
    console.info(JSON.stringify(summary, null, 2))

    expect(samples.length).toBeGreaterThan(0)
    expect(final.status).toBe('playing')
    if (initial && finalSample) {
      const toleranceMb = Math.max(100, initial.electron.totalMemoryMb * 0.35)
      expect(finalSample.electron.totalMemoryMb - initial.electron.totalMemoryMb).toBeLessThan(
        toleranceMb
      )
      if (initial.engine.rssMb !== null && finalSample.engine.rssMb !== null) {
        expect(finalSample.engine.rssMb - initial.engine.rssMb).toBeLessThan(
          Math.max(100, initial.engine.rssMb * 0.35)
        )
      }
    }
  } finally {
    await currentApp?.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(musicDir, { recursive: true, force: true })
  }
})
