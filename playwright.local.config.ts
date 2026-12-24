import { defineConfig } from '@playwright/test'

/**
 * Local-only verification suite.
 *
 * These tests need a real desktop session and, for CoreAudio/DMG checks, the
 * current macOS host. They are intentionally separate from the deterministic
 * `tests/e2e` suite that CI runs with the null audio backend.
 */
export default defineConfig({
  testDir: './tests/local',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off'
  }
})
