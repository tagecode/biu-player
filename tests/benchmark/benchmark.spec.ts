import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { arch, cpus, release, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { TrackQuery } from '../../src/shared/library'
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

type MemoryMetric = 'footprint' | 'pss' | 'workingSet'

interface ElectronMetrics {
  totalCpuPercent: number
  totalMemoryMb: number
  footprintMb: number | null
  memoryMetric: MemoryMetric
  processes: Array<{ type: string; cpuPercent: number; memoryMb: number }>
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

function processTree(rootPid: number): number[] {
  try {
    const output = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' })
    const rows = output
      .trim()
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter((parts) => parts.length === 2)
      .map((parts) => ({ pid: Number(parts[0]), ppid: Number(parts[1]) }))

    const children = new Map<number, number[]>()
    for (const row of rows) {
      children.set(row.ppid, [...(children.get(row.ppid) ?? []), row.pid])
    }

    const pids: number[] = []
    const pending = [rootPid]
    const seen = new Set<number>()
    while (pending.length > 0) {
      const pid = pending.pop()!
      if (seen.has(pid)) continue
      seen.add(pid)
      pids.push(pid)
      pending.push(...(children.get(pid) ?? []))
    }
    return pids
  } catch {
    return [rootPid]
  }
}

function readMacFootprintMb(rootPid: number): number | null {
  try {
    let totalBytes = 0
    for (const pid of processTree(rootPid)) {
      const output = execFileSync('footprint', ['-p', String(pid), '-f', 'bytes'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      })
      const match = output.match(/phys_footprint:\s+([\d.]+)/)
      if (match) totalBytes += Number.parseFloat(match[1]!)
    }
    return totalBytes > 0 ? totalBytes / 1024 / 1024 : null
  } catch {
    return null
  }
}

function readLinuxPssMb(rootPid: number): number | null {
  try {
    let totalKb = 0
    for (const pid of processTree(rootPid)) {
      try {
        const smaps = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8')
        const match = smaps.match(/^Pss:\s+(\d+)\s+kB/m)
        if (match) totalKb += Number.parseInt(match[1]!, 10)
      } catch {
        // A helper can exit between the process-tree scan and reading its maps.
      }
    }
    return totalKb > 0 ? totalKb / 1024 : null
  } catch {
    return null
  }
}

async function readElectronMetrics(app: RunningApp['app']): Promise<ElectronMetrics> {
  const metrics = await app.evaluate(({ app: electronApp }) => {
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

  const rootPid = app.process().pid
  if (process.platform === 'darwin' && rootPid) {
    const footprintMb = readMacFootprintMb(rootPid)
    return {
      ...metrics,
      footprintMb,
      memoryMetric: footprintMb === null ? 'workingSet' : 'footprint'
    }
  }
  if (process.platform === 'linux' && rootPid) {
    const footprintMb = readLinuxPssMb(rootPid)
    return { ...metrics, footprintMb, memoryMetric: footprintMb === null ? 'workingSet' : 'pss' }
  }
  return { ...metrics, footprintMb: null, memoryMetric: 'workingSet' }
}

async function measureStartup(
  userDataDir: string,
  waitForTrack: boolean
): Promise<{
  runtime: RunningApp
  shellMs: number
  firstTrackMs: number | null
}> {
  const startedAt = performance.now()
  const runtime = await launchApp(userDataDir)
  await runtime.page.getByTestId('app-shell').waitFor({ timeout: 30_000 })
  const shellMs = performance.now() - startedAt

  let firstTrackMs: number | null = null
  if (waitForTrack) {
    await runtime.page.getByTestId('track-row-1').waitFor({ timeout: 60_000 })
    firstTrackMs = performance.now() - startedAt
  }

  return { runtime, shellMs, firstTrackMs }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 0) {
    return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
  }
  return sorted[middle] ?? 0
}

async function timedQuery(
  page: Page,
  query: TrackQuery,
  runs = 5
): Promise<{ medianMs: number; valuesMs: number[]; total: number; returned: number }> {
  const runOnce = async (): Promise<{ ms: number; total: number; returned: number }> => {
    const startedAt = performance.now()
    const result = await page.evaluate(async (nextQuery) => {
      const data = await window.biu.library.queryTracks(nextQuery)
      return { total: data.total, returned: data.items.length }
    }, query)
    return { ms: performance.now() - startedAt, ...result }
  }

  // Warm each query once so JIT/SQLite statement caches are not part of the sample.
  await runOnce()

  const samples: Array<{ ms: number; total: number; returned: number }> = []
  for (let index = 0; index < runs; index += 1) {
    samples.push(await runOnce())
  }

  return {
    medianMs: median(samples.map((sample) => sample.ms)),
    valuesMs: samples.map((sample) => sample.ms),
    total: samples[samples.length - 1]?.total ?? 0,
    returned: samples[samples.length - 1]?.returned ?? 0
  }
}

async function measureScroll(page: Page): Promise<{
  averageMs: number
  p95Ms: number
  maxMs: number
  longTasks: number
}> {
  const scroller = page.getByTestId('main-scroll')
  await scroller.evaluate((element) => {
    element.scrollTop = 50_000 * 60
  })
  await page.getByTestId('track-row-50001').waitFor({ timeout: 30_000 })
  await page.waitForTimeout(250)

  // Warm the virtual list, page cache and V8 JIT before collecting frames.
  await page.evaluate(async () => {
    const container = document.querySelector<HTMLElement>('[data-testid="main-scroll"]')
    if (!container) throw new Error('Missing library scroll container')
    for (let index = 0; index < 30; index += 1) {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          container.scrollTop += 120
          resolve()
        })
      })
    }
  })
  await page.waitForTimeout(100)

  await page.evaluate(() => {
    const target = window as Window & {
      __biuBenchmark?: { longTasks: number; observer: PerformanceObserver }
    }
    const observer = new PerformanceObserver((list) => {
      target.__biuBenchmark!.longTasks += list.getEntries().length
    })
    target.__biuBenchmark = { longTasks: 0, observer }
    observer.observe({ entryTypes: ['longtask'] })
  })

  const frames = await page.evaluate(async () => {
    const container = document.querySelector<HTMLElement>('[data-testid="main-scroll"]')
    if (!container) throw new Error('Missing library scroll container')
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    const intervals: number[] = []
    let previous = window.performance.now()
    for (let index = 0; index < 180; index += 1) {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          const now = window.performance.now()
          intervals.push(now - previous)
          previous = now
          container.scrollTop += 120
          resolve()
        })
      })
    }
    return intervals
  })

  const longTasks = await page.evaluate(() => {
    const target = window as Window & {
      __biuBenchmark?: { longTasks: number; observer: PerformanceObserver }
    }
    target.__biuBenchmark?.observer.disconnect()
    return target.__biuBenchmark?.longTasks ?? 0
  })

  const sorted = [...frames].sort((a, b) => a - b)
  return {
    averageMs: frames.reduce((sum, value) => sum + value, 0) / frames.length,
    p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0,
    maxMs: sorted[sorted.length - 1] ?? 0,
    longTasks
  }
}

test('collects the final performance baseline', async () => {
  test.setTimeout(600_000)
  const emptyDir = makeUserDataDir()
  const normalDir = makeUserDataDir()
  const libraryDir = makeUserDataDir()
  const scanDir = makeUserDataDir()
  const musicDir = mkdtempSync(join(tmpdir(), 'biu-benchmark-music-'))
  const scanFilesDir = mkdtempSync(join(tmpdir(), 'biu-benchmark-scan-'))
  const packagedExecutable = process.env.BIU_E2E_EXECUTABLE?.trim()
  let currentApp: RunningApp['app'] | null = null

  try {
    // 1. Cold / warm startup with an empty library.
    const cold = await measureStartup(emptyDir, false)
    const coldShellMs = cold.shellMs
    const environmentInfo = await cold.runtime.app.evaluate(({ app: electronApp }) => ({
      appVersion: electronApp.getVersion(),
      electronVersion: process.versions.electron ?? null
    }))
    await cold.runtime.page.waitForTimeout(60_000)
    const emptyIdle = await readElectronMetrics(cold.runtime.app)
    await cold.runtime.app.close()
    currentApp = null

    const warm = await measureStartup(emptyDir, false)
    const warmShellMs = warm.shellMs
    await warm.runtime.app.close()
    currentApp = null

    // 2. Typical playback with one 30-second WAV and the default layout.
    writeSineWav(join(musicDir, 'benchmark-tone.wav'), 120)
    const normal = await measureStartup(normalDir, false)
    currentApp = normal.runtime.app
    await normal.runtime.page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
    }, musicDir)
    await scanLibrary(normal.runtime.page)
    const normalTrackId = await normal.runtime.page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({ search: 'benchmark-tone', limit: 1 })
      return result.items[0]?.id ?? null
    })
    if (normalTrackId === null) throw new Error('The typical playback fixture was not imported')
    await normal.runtime.page.evaluate(async (id) => {
      await window.biu.playback.playTrackIds([id])
    }, normalTrackId)
    await expect
      .poll(async () =>
        normal.runtime.page.evaluate(() =>
          window.biu.playback.getState().then((state) => state.status)
        )
      )
      .toBe('playing')
    await normal.runtime.page.waitForTimeout(60_000)
    const typicalPlayback = {
      electron: await readElectronMetrics(normal.runtime.app),
      engine: readEngineMetrics()
    }
    await normal.runtime.app.close()
    currentApp = null

    // 3. 100,000-track library: startup, search and grouping.
    seedLibrary(libraryDir, 100_000)

    const library = await measureStartup(libraryDir, true)
    currentApp = library.runtime.app
    const { page } = library.runtime

    const loadMetrics = await readElectronMetrics(library.runtime.app)

    const search = {
      pagedList: await timedQuery(page, { limit: 500, offset: 0 }),
      titleSearch: await timedQuery(page, { search: 'Track 054321', limit: 500 }),
      artistSearch: await timedQuery(page, { search: 'E2E Artist', limit: 500 })
    }

    const groupsStarted = performance.now()
    const artistGroups = await page.evaluate(async () => {
      const groups = await window.biu.library.getGroups('artists', '')
      return groups.length
    })
    const artistGroupsMs = performance.now() - groupsStarted

    // 4. Playback with the real engine subprocess plus 100k-track scroll sampling.
    await page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
    }, musicDir)
    await scanLibrary(page)

    const trackId = await page.evaluate(async () => {
      const result = await window.biu.library.queryTracks({ search: 'benchmark-tone', limit: 1 })
      return result.items[0]?.id ?? null
    })
    if (trackId === null) throw new Error('The benchmark audio fixture was not imported')

    await page.evaluate(async (id) => {
      await window.biu.playback.playTrackIds([id])
    }, trackId)
    await expect
      .poll(async () =>
        page.evaluate(() => window.biu.playback.getState().then((state) => state.status))
      )
      .toBe('playing')
    await expect
      .poll(async () =>
        page.evaluate(() => window.biu.playback.getState().then((state) => state.positionMs))
      )
      .toBeGreaterThan(400)

    await library.runtime.app.evaluate(({ app: electronApp }) => {
      electronApp.getAppMetrics()
    })
    await page.waitForTimeout(3_000)
    const playbackElectron = await readElectronMetrics(library.runtime.app)
    const playbackEngine = readEngineMetrics()

    const scroll = await measureScroll(page)

    await library.runtime.app.close()
    currentApp = null

    // 5. Scanning 10,000 real files.
    for (let index = 1; index <= 10_000; index += 1) {
      writeSineWav(join(scanFilesDir, `scan-${String(index).padStart(5, '0')}.wav`), 0.02, 8000, 1)
    }

    const scanRuntime = await measureStartup(scanDir, false)
    currentApp = scanRuntime.runtime.app
    const scanStartedAdd = performance.now()
    await scanRuntime.runtime.page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
    }, scanFilesDir)
    const addDirectoriesMs = performance.now() - scanStartedAdd

    const scanStartedAt = performance.now()
    const scanProgress = await scanRuntime.runtime.page.evaluate(async () => {
      await window.biu.library.startScan()
      const deadline = Date.now() + 180_000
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
      throw new Error('Timed out waiting for the 10,000-file benchmark scan')
    })
    const scanMs = performance.now() - scanStartedAt
    const scanSummary = await scanRuntime.runtime.page.evaluate(() =>
      window.biu.library.getSummary()
    )
    const scanElectron = await readElectronMetrics(scanRuntime.runtime.app)

    await scanRuntime.runtime.app.close()
    currentApp = null

    const result = {
      generatedAt: new Date().toISOString(),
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
        build: packagedExecutable
          ? 'electron-builder packaged app via Playwright'
          : 'electron-vite build; launched with local Electron',
        benchmarkTarget: packagedExecutable ? 'packaged' : 'dev',
        audioBackend: 'null'
      },
      startup: {
        emptyColdMs: coldShellMs,
        emptyWarmMs: warmShellMs,
        idleSettleSeconds: 60,
        emptyIdleMemoryMb: emptyIdle.footprintMb ?? emptyIdle.totalMemoryMb,
        emptyIdleWorkingSetMb: emptyIdle.totalMemoryMb,
        memoryMetric: emptyIdle.memoryMetric,
        library100kShellMs: library.shellMs,
        library100kFirstTrackMs: library.firstTrackMs
      },
      typicalPlayback: {
        electron: typicalPlayback.electron,
        engine: typicalPlayback.engine
      },
      library100k: {
        memoryAfterLoadMb: loadMetrics.footprintMb ?? loadMetrics.totalMemoryMb,
        memoryAfterLoadWorkingSetMb: loadMetrics.totalMemoryMb,
        search,
        artistGroups: { count: artistGroups, medianMs: artistGroupsMs }
      },
      playback: {
        engine: playbackEngine,
        electron: playbackElectron
      },
      scroll,
      scan10000Files: {
        addDirectoriesMs,
        scanMs,
        filesScanned: scanProgress.filesScanned,
        tracksFound: scanProgress.tracksFound,
        errors: scanProgress.errors,
        summaryTracks: scanSummary.tracks,
        electron: scanElectron
      }
    }

    mkdirSync('docs/benchmarks', { recursive: true })
    const outputPath = join(
      'docs',
      'benchmarks',
      `benchmark-${process.platform}-${process.arch}${packagedExecutable ? '-packaged' : ''}.json`
    )
    writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`)
    console.info(`[benchmark] wrote ${outputPath}`)
    console.info(JSON.stringify(result, null, 2))

    expect(scanProgress.phase).toBe('completed')
    expect(scanProgress.errors).toBe(0)
    expect(scanProgress.tracksFound).toBe(10_000)
    expect(scanSummary.tracks).toBe(10_000)
    expect(scroll.longTasks).toBe(0)
    expect(coldShellMs).toBeLessThan(3_000)
    expect(warmShellMs).toBeLessThan(3_000)
    expect(emptyIdle.memoryMetric).toBe(
      process.platform === 'darwin'
        ? 'footprint'
        : process.platform === 'linux'
          ? 'pss'
          : 'workingSet'
    )
    expect(emptyIdle.footprintMb ?? emptyIdle.totalMemoryMb).toBeLessThan(300)
    expect(
      typicalPlayback.electron.footprintMb ?? typicalPlayback.electron.totalMemoryMb
    ).toBeLessThan(450)
    expect(loadMetrics.footprintMb ?? loadMetrics.totalMemoryMb).toBeLessThan(700)
    expect(playbackElectron.footprintMb ?? playbackElectron.totalMemoryMb).toBeLessThan(700)
    expect(scroll.averageMs).toBeLessThan(20)
    expect(search.titleSearch.total).toBe(1)
    expect(search.artistSearch.total).toBe(100_000)
    expect(search.titleSearch.medianMs).toBeLessThan(100)
    expect(search.artistSearch.medianMs).toBeLessThan(100)
    expect(scanMs).toBeLessThan(60_000)
  } finally {
    await currentApp?.close().catch(() => undefined)
    removeUserDataDir(emptyDir)
    removeUserDataDir(normalDir)
    removeUserDataDir(libraryDir)
    removeUserDataDir(scanDir)
    rmSync(musicDir, { recursive: true, force: true })
    rmSync(scanFilesDir, { recursive: true, force: true })
  }
})

test('scans a configurable large library without freezing the UI', async () => {
  const fileCount = Number.parseInt(process.env.BIU_SCAN_FILES ?? '', 10)
  test.skip(
    !Number.isSafeInteger(fileCount) || fileCount <= 0,
    'Set BIU_SCAN_FILES=<file count> to run the large scan benchmark'
  )

  test.setTimeout(1_200_000)
  const packagedExecutable = process.env.BIU_E2E_EXECUTABLE?.trim()
  const userDataDir = makeUserDataDir()
  const scanFilesDir = mkdtempSync(join(tmpdir(), 'biu-scan-large-files-'))
  const templateDir = mkdtempSync(join(tmpdir(), 'biu-scan-large-template-'))
  let currentApp: RunningApp['app'] | null = null

  try {
    const templatePath = join(templateDir, 'scan-template.wav')
    writeSineWav(templatePath, 0.02, 8000, 1)
    for (let index = 1; index <= fileCount; index += 1) {
      linkSync(templatePath, join(scanFilesDir, `scan-${String(index).padStart(6, '0')}.wav`))
    }

    const runtime = await launchApp(userDataDir)
    currentApp = runtime.app
    const { page } = runtime
    await page.evaluate(async (directory) => {
      await window.biu.library.addDirectories([directory])
    }, scanFilesDir)

    const scan = await page.evaluate(async (count) => {
      const probe = { frames: 0, maxGapMs: 0, last: window.performance.now(), running: true }
      const tick = (): void => {
        if (!probe.running) return
        const now = window.performance.now()
        probe.maxGapMs = Math.max(probe.maxGapMs, now - probe.last)
        probe.last = now
        probe.frames += 1
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)

      const startedAt = window.performance.now()
      await window.biu.library.startScan()
      await new Promise((resolve) => setTimeout(resolve, 100))
      await window.biu.library.pauseScan()

      let paused = false
      const pauseDeadline = Date.now() + 10_000
      while (Date.now() < pauseDeadline) {
        const progress = await window.biu.library.getProgress()
        if (progress.phase === 'paused') {
          paused = true
          break
        }
        if (
          progress.phase === 'completed' ||
          progress.phase === 'error' ||
          progress.phase === 'cancelled'
        ) {
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      if (!paused) throw new Error('The large scan did not pause before completion')

      const pauseStartedAt = window.performance.now()
      await new Promise((resolve) => setTimeout(resolve, 300))
      await window.biu.library.resumeScan()
      const pauseHoldMs = window.performance.now() - pauseStartedAt

      const deadline = Date.now() + Math.max(120_000, count * 3)
      while (Date.now() < deadline) {
        const progress = await window.biu.library.getProgress()
        if (
          progress.phase === 'completed' ||
          progress.phase === 'error' ||
          progress.phase === 'cancelled'
        ) {
          probe.running = false
          return {
            progress,
            frames: probe.frames,
            maxGapMs: probe.maxGapMs,
            paused,
            pauseHoldMs,
            elapsedMs: window.performance.now() - startedAt
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      probe.running = false
      throw new Error('Timed out waiting for the large scan')
    }, fileCount)

    const electron = await readElectronMetrics(runtime.app)
    const result = {
      generatedAt: new Date().toISOString(),
      platform: process.platform,
      arch: arch(),
      environment: {
        build: packagedExecutable ? 'electron-builder packaged app via Playwright' : 'dev',
        audioBackend: 'null'
      },
      fileCount,
      scan,
      electron
    }

    mkdirSync('docs/benchmarks', { recursive: true })
    const outputPath = join(
      'docs',
      'benchmarks',
      `scan-${fileCount}-${process.platform}-${process.arch}${packagedExecutable ? '-packaged' : ''}.json`
    )
    writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`)
    console.info(`[benchmark] wrote ${outputPath}`)
    console.info(JSON.stringify(result, null, 2))

    expect(scan.progress.phase).toBe('completed')
    expect(scan.paused).toBe(true)
    expect(scan.progress.filesScanned).toBe(fileCount)
    expect(scan.progress.tracksFound).toBe(fileCount)
    expect(scan.progress.errors).toBe(0)
    expect(scan.maxGapMs).toBeLessThan(500)
    expect(scan.elapsedMs).toBeLessThan(600_000)
  } finally {
    await currentApp?.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
    rmSync(scanFilesDir, { recursive: true, force: true })
    rmSync(templateDir, { recursive: true, force: true })
  }
})
