import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { launchApp, makeUserDataDir, removeUserDataDir } from '../e2e/helpers'

interface PackageInfo {
  version: string
}

function packageVersion(): string {
  const info = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as PackageInfo
  return info.version
}

function findDmg(arch: string, version: string): string | null {
  const explicit = process.env.BIU_DMG_PATH?.trim()
  if (explicit) {
    const path = resolve(process.cwd(), explicit)
    return existsSync(path) ? path : null
  }

  const dist = join(process.cwd(), 'dist')
  if (!existsSync(dist)) return null
  const preferred = join(dist, `BiuPlayer_${version}_mac_${arch}.dmg`)
  if (existsSync(preferred)) return preferred

  const fallback = readdirSync(dist)
    .filter((name) => /^BiuPlayer_.*_mac_.*\.dmg$/.test(name) && name.includes(`_${arch}.dmg`))
    .map((name) => join(dist, name))
    .sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs)[0]
  return fallback ?? null
}

test.describe('local macOS DMG smoke', () => {
  test.skip(process.platform !== 'darwin', 'requires macOS hdiutil')

  test('verifies, mounts, launches and detaches the packaged DMG', async () => {
    const version = packageVersion()
    const dmgPath = findDmg(process.arch, version)
    test.skip(!dmgPath, 'No local macOS DMG; run pnpm run build:mac or set BIU_DMG_PATH')
    if (!dmgPath) return

    const mountDir = mkdtempSync(join(tmpdir(), 'biu-local-dmg-'))
    const userDataDir = makeUserDataDir()
    const previousExecutable = process.env.BIU_E2E_EXECUTABLE
    let runtime: Awaited<ReturnType<typeof launchApp>> | null = null
    let attached = false

    try {
      execFileSync('hdiutil', ['verify', dmgPath], { stdio: 'ignore' })
      execFileSync(
        'hdiutil',
        ['attach', '-nobrowse', '-readonly', '-mountpoint', mountDir, dmgPath],
        { stdio: 'ignore' }
      )
      attached = true

      const appName = readdirSync(mountDir).find((name) => name.endsWith('.app'))
      if (!appName) throw new Error(`No .app found in mounted DMG: ${mountDir}`)
      const appPath = join(mountDir, appName)
      const executableName = appName.replace(/\.app$/, '')
      const executable = join(appPath, 'Contents', 'MacOS', executableName)
      if (!existsSync(executable)) {
        throw new Error(`Packaged executable not found: ${executable}`)
      }

      process.env.BIU_E2E_EXECUTABLE = executable
      runtime = await launchApp(userDataDir)
      await expect(runtime.page.getByTestId('app-shell')).toBeVisible()
      const runningVersion = await runtime.app.evaluate(({ app }) => app.getVersion())
      expect(runningVersion).toBe(version)
    } finally {
      if (runtime) await runtime.app.close().catch(() => undefined)
      if (previousExecutable === undefined) {
        delete process.env.BIU_E2E_EXECUTABLE
      } else {
        process.env.BIU_E2E_EXECUTABLE = previousExecutable
      }
      if (attached) {
        try {
          execFileSync('hdiutil', ['detach', mountDir, '-quiet'], { stdio: 'ignore' })
        } catch {
          execFileSync('hdiutil', ['detach', mountDir, '-force', '-quiet'], { stdio: 'ignore' })
        }
      }
      rmSync(mountDir, { recursive: true, force: true })
      removeUserDataDir(userDataDir)
    }
  })
})
