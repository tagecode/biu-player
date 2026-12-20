import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/benchmark',
  testMatch: 'benchmark.spec.ts',
  timeout: 600_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['line']],
  use: {
    trace: 'off',
    screenshot: 'off',
    video: 'off'
  }
})
