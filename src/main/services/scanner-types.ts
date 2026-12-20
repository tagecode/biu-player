export interface ScanRoot {
  directoryId: number
  path: string
}

export interface KnownFile {
  mtimeMs: number
  fileSize: number
}

export interface ScanWorkerData {
  roots: Array<ScanRoot & { knownFiles: Record<string, KnownFile> }>
  excludeHidden: boolean
  excludeDirectories: string[]
}

export interface ScannedTrack {
  directoryId: number
  path: string
  filename: string
  title: string
  artist: string
  album: string
  albumArtist: string
  genre: string
  year: number | null
  trackNo: number | null
  discNo: number | null
  durationMs: number
  format: string
  sampleRate: number | null
  bitDepth: number | null
  channels: number | null
  bitrate: number | null
  fileSize: number
  mtimeMs: number
  searchText: string
  pinyin: string
  pinyinInitials: string
}

export type ScanWorkerCommand = { type: 'pause' } | { type: 'resume' } | { type: 'cancel' }

export type ScanWorkerMessage =
  | { type: 'tracks'; tracks: ScannedTrack[] }
  | { type: 'unchanged'; paths: string[] }
  | { type: 'issue'; path: string; message: string }
  | {
      type: 'progress'
      directoryId: number
      currentPath: string | null
      filesScanned: number
      tracksFound: number
      errors: number
    }
  | { type: 'directory-done'; directoryId: number; lastScannedAt: number; complete: boolean }
  | {
      type: 'done'
      cancelled: boolean
      filesScanned: number
      tracksFound: number
      errors: number
      startedAt: number
      finishedAt: number
    }
