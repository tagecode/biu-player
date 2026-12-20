import type { BiuApi } from '@shared/api'

declare global {
  interface Window {
    biu: BiuApi
  }
}

export {}
