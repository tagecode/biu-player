import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const developmentCspPlugin = (): Plugin => ({
  name: 'biu-development-csp',
  apply: 'serve',
  transformIndexHtml(html) {
    return html.replace(
      "connect-src 'none'",
      "connect-src 'self' ws://localhost:* http://localhost:*"
    )
  }
})

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          scanner: resolve('src/main/workers/scanner.ts')
        }
      }
    },
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  preload: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react(), tailwindcss(), developmentCspPlugin()]
  }
})
