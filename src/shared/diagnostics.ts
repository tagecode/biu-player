export type CrashSource = 'main' | 'renderer' | 'child'

export interface CrashNotice {
  source: CrashSource
  reason: string
  at: number
  processType?: string
  exitCode?: number
}

export interface DiagnosticsExportOptions {
  redactPaths?: boolean
}

export interface DiagnosticsExportResult {
  path: string
  files: number
  bytes: number
  redacted: boolean
}
