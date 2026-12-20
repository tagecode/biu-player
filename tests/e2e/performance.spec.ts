import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  launchApp,
  makeUserDataDir,
  removeUserDataDir,
  scanLibrary,
  seedLibrary,
  writeSineWav
} from './helpers'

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

function readNativeEngineCpuPercent(): number | null {
  if (process.platform === 'win32') return null
  try {
    const output = execFileSync('ps', ['-axo', 'pcpu=,command='], { encoding: 'utf8' })
    const values = output
      .split('\n')
      .filter((line) => line.includes('biu-audio-engine'))
      .map((line) => Number.parseFloat(line.trim().split(/\s+/)[0] ?? ''))
      .filter((value) => Number.isFinite(value))
    if (values.length === 0) return null
    return values.reduce((sum, value) => sum + value, 0)
  } catch {
    return null
  }
}

test.describe('performance budgets', () => {
  test('keeps 100k virtualization and playback responsive', async () => {
    test.setTimeout(180_000)
    const userDataDir = makeUserDataDir()
    const musicDir = mkdtempSync(join(tmpdir(), 'biu-perf-music-'))
    seedLibrary(userDataDir, 100_000)
    writeSineWav(join(musicDir, 'perf-tone.wav'), 30)
    let app: import('@playwright/test').ElectronApplication | null = null

    try {
      const runtime = await launchApp(userDataDir)
      app = runtime.app
      const { page } = runtime

      await expect(page.getByTestId('main-panel')).toBeVisible()
      await expect(page.getByTestId('track-row-1')).toBeVisible({ timeout: 30_000 })

      await page.evaluate(async (directory) => {
        await window.biu.library.addDirectories([directory])
      }, musicDir)
      const scan = await scanLibrary(page)
      expect(scan.phase).toBe('completed')

      const trackId = await page.evaluate(async () => {
        const result = await window.biu.library.queryTracks({ search: 'perf-tone', limit: 1 })
        return result.items[0]?.id ?? null
      })
      if (trackId === null) throw new Error('The performance fixture track was not imported')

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

      // Let startup settle, then sample playback-only CPU/working set.
      await runtime.app.evaluate(({ app: electronApp }) => {
        electronApp.getAppMetrics()
      })
      await page.waitForTimeout(3_000)
      const engineCpu = readNativeEngineCpuPercent()
      const metrics = await runtime.app.evaluate(({ app: electronApp }) => {
        const entries = electronApp.getAppMetrics().map((metric) => ({
          type: metric.type,
          cpu: metric.cpu.percentCPUUsage,
          memoryKb: metric.memory.workingSetSize
        }))
        return {
          entries,
          totalCpu: entries.reduce((sum, entry) => sum + entry.cpu, 0),
          totalMemoryMb: entries.reduce((sum, entry) => sum + entry.memoryKb, 0) / 1024
        }
      })

      const rootPid = app.process().pid
      let memoryMb = metrics.totalMemoryMb
      let memoryMetric = 'workingSet'
      if (process.platform === 'darwin' && rootPid) {
        const footprintMb = readMacFootprintMb(rootPid)
        if (footprintMb !== null) {
          memoryMb = footprintMb
          memoryMetric = 'footprint'
        }
      } else if (process.platform === 'linux' && rootPid) {
        const pssMb = readLinuxPssMb(rootPid)
        if (pssMb !== null) {
          memoryMb = pssMb
          memoryMetric = 'pss'
        }
      }

      console.info(
        `[perf] playback engineCpu=${engineCpu === null ? 'n/a' : `${engineCpu.toFixed(2)}%`} ` +
          `electronCpu=${metrics.totalCpu.toFixed(2)}% memory=${memoryMb.toFixed(1)}MB (${memoryMetric})`
      )

      // Scroll inside one already loaded 500-row page and collect frame intervals.
      const scroller = page.getByTestId('main-scroll')
      await scroller.evaluate((element) => {
        element.scrollTop = 50_000 * 60
      })
      await expect(page.getByTestId('track-row-50001')).toBeVisible({ timeout: 20_000 })
      await page.waitForTimeout(250)

      await page.evaluate(() => {
        const target = window as Window & {
          __biuPerf?: { longTasks: number; observer: PerformanceObserver }
        }
        const observer = new PerformanceObserver((list) => {
          target.__biuPerf!.longTasks += list.getEntries().length
        })
        target.__biuPerf = { longTasks: 0, observer }
        observer.observe({ entryTypes: ['longtask'] })
      })

      const frames = await page.evaluate(async () => {
        const container = document.querySelector<HTMLElement>('[data-testid="main-scroll"]')
        if (!container) throw new Error('Missing library scroll container')
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        const intervals: number[] = []
        let previous = performance.now()
        for (let index = 0; index < 180; index += 1) {
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => {
              const now = performance.now()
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
          __biuPerf?: { longTasks: number; observer: PerformanceObserver }
        }
        target.__biuPerf?.observer.disconnect()
        return target.__biuPerf?.longTasks ?? 0
      })

      const sorted = [...frames].sort((a, b) => a - b)
      const average = frames.reduce((sum, value) => sum + value, 0) / frames.length
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0
      const maximum = sorted[sorted.length - 1] ?? 0
      console.info(
        `[perf] scroll frames avg=${average.toFixed(2)}ms p95=${p95.toFixed(2)}ms max=${maximum.toFixed(2)}ms longTasks=${longTasks}`
      )

      expect(average).toBeLessThan(20)
      expect(p95).toBeLessThan(40)
      expect(longTasks).toBe(0)
      expect(memoryMb).toBeLessThan(700)
      if (engineCpu !== null) expect(engineCpu).toBeLessThan(3)
    } finally {
      await app?.close()
      removeUserDataDir(userDataDir)
      rmSync(musicDir, { recursive: true, force: true })
    }
  })
})
