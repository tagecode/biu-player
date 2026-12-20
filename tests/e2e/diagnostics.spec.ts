import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { expect, test } from '@playwright/test'
import { launchApp, makeUserDataDir, removeUserDataDir, type RunningApp } from './helpers'

test('exports a diagnostics bundle and honors the path-redaction setting', async () => {
  const userDataDir = makeUserDataDir()
  let runtime: RunningApp | null = null

  try {
    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()

    await page.getByTestId('settings-open').click()
    await page.getByTestId('settings-nav-data').click()
    await page.getByTestId('settings-export-diagnostics').click()
    await expect(page.getByTestId('settings-diagnostics-path')).toBeVisible()

    const diagnosticsDir = join(userDataDir, 'diagnostics')
    await expect
      .poll(() => (existsSync(diagnosticsDir) ? readdirSync(diagnosticsDir).length : 0))
      .toBe(1)
    const firstFile = readdirSync(diagnosticsDir)[0]
    const firstReport = readReport(join(diagnosticsDir, firstFile))
    expect(firstReport.redacted).toBe(true)
    expect(firstReport.paths.userData).toBe('<app-data>')

    await page.getByTestId('settings-diagnostics-redact').click()
    await expect(page.getByTestId('settings-export-diagnostics')).toBeEnabled()
    await page.getByTestId('settings-export-diagnostics').click()
    await expect.poll(() => readdirSync(diagnosticsDir).length).toBe(2)

    const secondFile = readdirSync(diagnosticsDir).find((name) => name !== firstFile)
    expect(secondFile).toBeTruthy()
    const secondReport = readReport(join(diagnosticsDir, secondFile!))
    expect(secondReport.redacted).toBe(false)
    expect(secondReport.paths.userData).toBe(userDataDir)
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})

test('shows a notice for a crash marker left by the previous session', async () => {
  const userDataDir = makeUserDataDir()
  let runtime: RunningApp | null = null

  try {
    const marker = join(userDataDir, 'last-crash.json')
    writeFileSync(
      marker,
      JSON.stringify({ source: 'renderer', reason: 'crashed', at: Date.now() }),
      'utf8'
    )

    runtime = await launchApp(userDataDir)
    const page = runtime.page
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(page.getByTestId('notice')).toContainText('检测到上次异常退出')

    await expect.poll(() => existsSync(marker)).toBe(false)
  } finally {
    if (runtime) await runtime.app.close().catch(() => undefined)
    removeUserDataDir(userDataDir)
  }
})

interface DiagnosticsReport {
  redacted: boolean
  paths: {
    userData: string
    logs: string
    crashes: string
  }
}

function readReport(filePath: string): DiagnosticsReport {
  const archive = unzipSync(readFileSync(filePath))
  return JSON.parse(strFromU8(archive['report.json'])) as DiagnosticsReport
}
