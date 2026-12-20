import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@renderer': resolve('src/renderer/src')
    }
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    restoreMocks: true,
    clearMocks: true,
    coverage: {
      provider: 'v8',
      include: [
        'src/main/services/**/*.ts',
        'src/main/security/**/*.ts',
        'src/main/ipc/validation.ts',
        'src/shared/**/*.ts'
      ],
      reporter: ['text', 'lcov', 'html'],
      thresholds: {
        statements: 60,
        branches: 60,
        functions: 60,
        lines: 60,
        'src/main/services/database.ts': { lines: 80 },
        'src/main/services/playback-service.ts': { lines: 80 },
        'src/main/services/library-repository.ts': { lines: 80 },
        'src/main/services/library-service.ts': { lines: 80 },
        'src/main/services/playlist-repository.ts': { lines: 80 },
        'src/main/services/playlist-service.ts': { lines: 80 },
        'src/main/services/app-paths.ts': { lines: 80 },
        'src/main/services/config-store.ts': { lines: 80 },
        'src/main/services/metadata.ts': { lines: 80 },
        'src/main/services/lyrics-service.ts': { lines: 80 },
        'src/main/services/engine-binary.ts': { lines: 80 },
        'src/main/services/queue-repository.ts': { lines: 80 },
        'src/main/services/crash-tracker.ts': { lines: 80 },
        'src/main/services/diagnostics.ts': { lines: 80 },
        'src/main/services/open-request-args.ts': { lines: 80 },
        'src/main/ipc/validation.ts': { lines: 80 },
        'src/main/security/network-guard.ts': { lines: 80 },
        'src/main/security/paths.ts': { lines: 80 },
        'src/shared/config.ts': { lines: 80 },
        'src/shared/lyrics.ts': { lines: 80 }
      }
    }
  }
})
