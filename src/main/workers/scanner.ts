import { readdir, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { AUDIO_EXTENSIONS } from '@shared/library'
import { parseTrackMetadata } from '../services/metadata'
import { isExcludedDirectory } from '../services/scanner-paths'
import type {
  ScanWorkerCommand,
  ScanWorkerData,
  ScanWorkerMessage,
  ScannedTrack
} from '../services/scanner-types'

const data = workerData as ScanWorkerData
const port = parentPort
const audioExtensions = new Set<string>(AUDIO_EXTENSIONS)
const MAX_ISSUES = 100

if (!port) {
  throw new Error('Scanner worker must run inside a worker thread')
}

let paused = false
let cancelled = false
let resumeResolver: (() => void) | null = null
let issuesSent = 0

port.on('message', (message: ScanWorkerCommand) => {
  if (message.type === 'pause') {
    paused = true
  } else if (message.type === 'resume') {
    paused = false
    resumeResolver?.()
    resumeResolver = null
  } else if (message.type === 'cancel') {
    cancelled = true
    paused = false
    resumeResolver?.()
    resumeResolver = null
  }
})

function send(message: ScanWorkerMessage): void {
  port?.postMessage(message)
}

async function checkpoint(): Promise<boolean> {
  if (cancelled) return false
  while (paused && !cancelled) {
    await new Promise<void>((resolve) => {
      resumeResolver = resolve
    })
  }
  return !cancelled
}

function isAudioFile(name: string): boolean {
  return audioExtensions.has(extname(name).slice(1).toLocaleLowerCase())
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function run(): Promise<void> {
  const startedAt = Date.now()
  const finishedAt = (): number => Date.now()
  let filesScanned = 0
  let tracksFound = 0
  let errors = 0
  let lastProgressAt = 0

  const pendingTracks: ScannedTrack[] = []
  const pendingUnchanged: string[] = []

  const flushTracks = (): void => {
    if (pendingTracks.length > 0) {
      send({ type: 'tracks', tracks: pendingTracks.splice(0) })
    }
  }

  const flushUnchanged = (): void => {
    if (pendingUnchanged.length > 0) {
      send({ type: 'unchanged', paths: pendingUnchanged.splice(0) })
    }
  }

  const flush = (): void => {
    flushTracks()
    flushUnchanged()
  }

  const reportIssue = (path: string, error: unknown): void => {
    errors += 1
    if (issuesSent < MAX_ISSUES) {
      issuesSent += 1
      send({ type: 'issue', path, message: errorMessage(error) })
    }
  }

  const sendProgress = (directoryId: number, currentPath: string | null | undefined): void => {
    const now = Date.now()
    if (now - lastProgressAt < 200 && currentPath !== null) return
    lastProgressAt = now
    send({
      type: 'progress',
      directoryId,
      currentPath: currentPath ?? null,
      filesScanned,
      tracksFound,
      errors
    })
  }

  sendProgress(data.roots[0]?.directoryId ?? 0, null)

  for (const root of data.roots) {
    if (!(await checkpoint())) break

    if (isExcludedDirectory(root.path, data.excludeDirectories)) {
      send({
        type: 'directory-done',
        directoryId: root.directoryId,
        lastScannedAt: Date.now(),
        complete: true
      })
      continue
    }

    const directories: string[] = [root.path]
    let rootDone = false
    let directoryReadError = false

    while (directories.length > 0) {
      if (!(await checkpoint())) break
      const directory = directories.pop() as string

      let entries
      try {
        entries = await readdir(directory, { withFileTypes: true })
      } catch (error) {
        directoryReadError = true
        reportIssue(directory, error)
        continue
      }

      entries.sort((left, right) =>
        left.name.localeCompare(right.name, undefined, { numeric: true })
      )

      for (const entry of entries) {
        if (!(await checkpoint())) break
        if (data.excludeHidden && entry.name.startsWith('.')) continue
        if (entry.isSymbolicLink()) continue

        const entryPath = join(directory, entry.name)

        if (entry.isDirectory()) {
          if (!isExcludedDirectory(entryPath, data.excludeDirectories)) {
            directories.push(entryPath)
          }
          continue
        }

        if (!entry.isFile() || !isAudioFile(entry.name)) continue

        sendProgress(root.directoryId, entryPath)

        let fileStat
        try {
          fileStat = await stat(entryPath)
        } catch (error) {
          reportIssue(entryPath, error)
          continue
        }

        const known = root.knownFiles[entryPath]
        if (
          known &&
          known.fileSize === fileStat.size &&
          Math.abs(known.mtimeMs - fileStat.mtimeMs) < 1
        ) {
          pendingUnchanged.push(entryPath)
          filesScanned += 1
          if (pendingUnchanged.length >= 100) flushUnchanged()
          continue
        }

        try {
          const track = await parseTrackMetadata(root.directoryId, entryPath, fileStat)
          pendingTracks.push(track)
          tracksFound += 1
          if (pendingTracks.length >= 50) flushTracks()
        } catch (error) {
          reportIssue(entryPath, error)
        }

        filesScanned += 1
      }

      if (cancelled) break

      if (directories.length === 0) {
        rootDone = true
      }
    }

    flush()

    if (rootDone && !cancelled) {
      send({
        type: 'directory-done',
        directoryId: root.directoryId,
        lastScannedAt: Date.now(),
        complete: !directoryReadError
      })
    }
  }

  sendProgress(data.roots[data.roots.length - 1]?.directoryId ?? 0, cancelled ? null : undefined)
  send({
    type: 'done',
    cancelled,
    filesScanned,
    tracksFound,
    errors,
    startedAt,
    finishedAt: finishedAt()
  })
}

void run()
