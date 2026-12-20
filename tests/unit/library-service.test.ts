import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Worker } from 'node:worker_threads'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseService } from '../../src/main/services/database'
import { LibraryRepository } from '../../src/main/services/library-repository'
import { LibraryService } from '../../src/main/services/library-service'
import type {
  ScanWorkerCommand,
  ScanWorkerData,
  ScanWorkerMessage,
  ScannedTrack
} from '../../src/main/services/scanner-types'

const tempRoots: string[] = []
const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempDir(prefix = 'biu-library-test'): string {
  const root = mkdtempSync(join(tmpdir(), `${prefix}-`))
  tempRoots.push(root)
  return root
}

function makeTrack(
  path: string,
  directoryId: number,
  overrides: Partial<ScannedTrack> = {}
): ScannedTrack {
  const filename = path.split('/').pop() ?? path
  const title = overrides.title ?? filename.replace(/\.[^.]+$/, '')
  return {
    directoryId,
    path,
    filename,
    title,
    artist: '',
    album: '',
    albumArtist: '',
    genre: '',
    year: null,
    trackNo: null,
    discNo: null,
    durationMs: 180_000,
    format: 'WAV',
    sampleRate: 44_100,
    bitDepth: 16,
    channels: 2,
    bitrate: 1_411,
    fileSize: 1024,
    mtimeMs: 100,
    searchText: title.toLocaleLowerCase(),
    pinyin: '',
    pinyinInitials: '',
    ...overrides
  }
}

function writeWav(path: string, seconds = 0.2): void {
  const sampleRate = 44_100
  const channels = 2
  const frameCount = Math.round(sampleRate * seconds)
  const dataSize = frameCount * channels * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * channels * 2, 28)
  buffer.writeUInt16LE(channels * 2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)
  for (let frame = 0; frame < frameCount; frame += 1) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * frame) / sampleRate) * 0.2 * 32767)
    for (let channel = 0; channel < channels; channel += 1) {
      buffer.writeInt16LE(sample, 44 + (frame * channels + channel) * 2)
    }
  }
  writeFileSync(path, buffer)
}

class FakeWorker {
  readonly commands: ScanWorkerCommand[] = []
  readonly data: ScanWorkerData
  terminated = false
  private listeners = new Map<string, Set<(...args: unknown[]) => void>>()

  constructor(data: ScanWorkerData) {
    this.data = data
  }

  on(event: string, listener: (...args: unknown[]) => void): this {
    const set = this.listeners.get(event) ?? new Set()
    set.add(listener)
    this.listeners.set(event, set)
    return this
  }

  postMessage(command: ScanWorkerCommand): void {
    this.commands.push(command)
  }

  terminate(): Promise<number> {
    this.terminated = true
    return Promise.resolve(0)
  }

  emitMessage(message: ScanWorkerMessage): void {
    for (const listener of [...(this.listeners.get('message') ?? [])]) listener(message)
  }

  emitError(error: Error): void {
    for (const listener of [...(this.listeners.get('error') ?? [])]) listener(error)
  }

  emitExit(code: number): void {
    for (const listener of [...(this.listeners.get('exit') ?? [])]) listener(code)
  }
}

interface ServiceOptions {
  failCreate?: boolean
  autoScan?: (worker: FakeWorker, data: ScanWorkerData) => void
  excludeHidden?: boolean
  excludeDirectories?: string[]
}

function createService(options: ServiceOptions = {}): {
  service: LibraryService
  repository: LibraryRepository
  workers: FakeWorker[]
  workerData: ScanWorkerData[]
} {
  const database = new DatabaseService(':memory:')
  cleanups.push(() => database.close())
  const repository = new LibraryRepository(database.getDb())
  const workers: FakeWorker[] = []
  const workerData: ScanWorkerData[] = []
  const service = new LibraryService(repository, {
    workerPath: 'fake-scanner',
    getExcludeHidden: () => options.excludeHidden ?? true,
    getExcludeDirectories: () => options.excludeDirectories ?? [],
    createWorker: (_path, data) => {
      if (options.failCreate) throw new Error('spawn failed')
      const worker = new FakeWorker(data)
      workers.push(worker)
      workerData.push(data)
      if (options.autoScan) {
        const autoScan = options.autoScan
        setTimeout(() => autoScan(worker, data), 0)
      }
      return worker as unknown as Worker
    }
  })
  return { service, repository, workers, workerData }
}

describe('LibraryService', () => {
  it('stages known files and applies worker messages, missing detection and lifecycle', () => {
    const root = tempDir()
    const { service, repository, workers, workerData } = createService()
    const directory = repository.addDirectory(root)
    const present = makeTrack(join(root, 'present.wav'), directory.id, {
      title: 'Present',
      fileSize: 11
    })
    const gone = makeTrack(join(root, 'gone.wav'), directory.id, { title: 'Gone' })
    const back = makeTrack(join(root, 'back.wav'), directory.id, { title: 'Back' })
    repository.upsertTracks([present, gone, back])
    repository.markMissing([back.path])
    const progressEvents: string[] = []
    service.onProgress((progress) => progressEvents.push(progress.phase))
    const changed = vi.fn()
    service.onChanged(changed)

    service.startScan()
    const worker = workers[0]
    if (!worker) throw new Error('worker was not created')
    expect(service.getProgress()).toMatchObject({ phase: 'scanning', active: true })
    expect(workerData[0]?.excludeHidden).toBe(true)
    expect(workerData[0]?.excludeDirectories).toEqual([])
    expect(Object.keys(workerData[0]?.roots[0]?.knownFiles ?? {})).toHaveLength(3)
    expect(workerData[0]?.roots[0]?.knownFiles[present.path]).toMatchObject({
      mtimeMs: present.mtimeMs,
      fileSize: present.fileSize
    })

    worker.emitMessage({
      type: 'progress',
      directoryId: directory.id,
      currentPath: present.path,
      filesScanned: 3,
      tracksFound: 1,
      errors: 0
    })
    expect(service.getProgress()).toMatchObject({
      currentPath: present.path,
      filesScanned: 3,
      tracksFound: 1,
      errors: 0
    })

    worker.emitMessage({ type: 'unchanged', paths: [present.path, back.path] })
    const fresh = makeTrack(join(root, 'fresh.wav'), directory.id, { title: 'Fresh' })
    worker.emitMessage({ type: 'tracks', tracks: [fresh] })
    worker.emitMessage({ type: 'issue', path: present.path, message: 'bad tag' })
    worker.emitMessage({
      type: 'directory-done',
      directoryId: directory.id,
      lastScannedAt: 555,
      complete: true
    })

    expect(service.getProgress().errors).toBe(1)
    expect(repository.getTrackByPath(gone.path)?.missing).toBe(true)
    expect(repository.getTrackByPath(back.path)?.missing).toBe(false)
    expect(repository.getTrackByPath(present.path)?.missing).toBe(false)
    expect(repository.getTrackByPath(fresh.path)?.title).toBe('Fresh')
    expect(service.getDirectories()[0]?.lastScannedAt).toBe(555)
    const storedPresent = repository.getTrackByPath(present.path)
    expect(storedPresent?.title).toBe('Present')
    expect(service.getTrack(storedPresent?.id ?? -1)?.title).toBe('Present')
    expect(service.getTrackIds({})).toContain(storedPresent?.id)
    expect(service.queryTracks({ limit: 20 }).items.length).toBeGreaterThanOrEqual(3)
    expect(service.getSummary().tracks).toBe(3)
    expect(service.getGroups('artists', '')).toBeInstanceOf(Array)
    expect(changed).toHaveBeenCalledTimes(1)

    worker.emitMessage({
      type: 'done',
      cancelled: false,
      filesScanned: 3,
      tracksFound: 1,
      errors: 1,
      startedAt: 1,
      finishedAt: 2
    })
    expect(service.getProgress()).toMatchObject({
      phase: 'completed',
      active: false,
      filesScanned: 3,
      tracksFound: 1,
      errors: 1,
      currentPath: null
    })
    expect(worker.terminated).toBe(true)
    expect(changed).toHaveBeenCalledTimes(2)
    expect(progressEvents).toContain('completed')
  })

  it('does not mark missing when a directory scan is incomplete', () => {
    const root = tempDir()
    const { service, repository, workers } = createService()
    const directory = repository.addDirectory(root)
    const track = makeTrack(join(root, 'keep.wav'), directory.id)
    repository.upsertTracks([track])
    service.startScan()
    const worker = workers[0]
    if (!worker) throw new Error('worker was not created')

    worker.emitMessage({
      type: 'directory-done',
      directoryId: directory.id,
      lastScannedAt: 777,
      complete: false
    })
    expect(repository.getTrackByPath(track.path)?.missing).toBe(false)
    expect(service.getDirectories()[0]?.lastScannedAt).toBeNull()

    worker.emitMessage({
      type: 'done',
      cancelled: false,
      filesScanned: 1,
      tracksFound: 0,
      errors: 0,
      startedAt: 1,
      finishedAt: 2
    })
    expect(service.getProgress().phase).toBe('completed')
  })

  it('pauses, resumes, cancels and disposes scans safely', async () => {
    const root = tempDir()
    const { service, workers } = createService()
    const empty = createService()
    expect(empty.service.pauseScan().phase).toBe('idle')
    expect(empty.service.resumeScan().phase).toBe('idle')
    expect(empty.service.cancelScan().phase).toBe('idle')
    expect(empty.service.dispose()).toBeUndefined()

    const directory = service.getDirectories()
    expect(directory).toHaveLength(0)
    await service.addDirectories([root])
    service.startScan()
    service.startScan()
    const worker = workers[0]
    if (!worker) throw new Error('worker was not created')
    expect(workers).toHaveLength(1)
    service.pauseScan()
    service.pauseScan()
    expect(workers[0]?.commands.map((command) => command.type)).toEqual(['pause'])
    service.resumeScan()
    service.resumeScan()
    expect(worker.commands.map((command) => command.type)).toEqual(['pause', 'resume'])
    service.cancelScan()
    expect(worker.commands.map((command) => command.type)).toEqual(['pause', 'resume', 'cancel'])
    worker.emitMessage({
      type: 'done',
      cancelled: true,
      filesScanned: 0,
      tracksFound: 0,
      errors: 0,
      startedAt: 1,
      finishedAt: 2
    })
    expect(service.getProgress().phase).toBe('cancelled')

    service.startScan()
    service.dispose()
    expect(service.getProgress().active).toBe(false)
    expect(workers[1]?.terminated).toBe(true)
  })

  it('marks the scan as failed on worker error, exit or failed worker creation', async () => {
    const root = tempDir()
    const first = createService()
    await first.service.addDirectories([root])
    first.service.startScan()
    const worker = first.workers[0]
    if (!worker) throw new Error('worker was not created')
    worker.emitError(new Error('boom'))
    expect(first.service.getProgress()).toMatchObject({
      phase: 'error',
      active: false,
      message: 'boom'
    })
    expect(worker.terminated).toBe(true)
    worker.emitMessage({
      type: 'done',
      cancelled: false,
      filesScanned: 0,
      tracksFound: 0,
      errors: 0,
      startedAt: 1,
      finishedAt: 2
    })
    expect(first.service.getProgress().phase).toBe('error')

    first.service.startScan()
    first.workers[1]?.emitExit(3)
    expect(first.service.getProgress()).toMatchObject({
      phase: 'error',
      message: 'Library scanner exited unexpectedly with code 3'
    })

    const failing = createService({ failCreate: true })
    await failing.service.addDirectories([tempDir()])
    failing.service.startScan()
    expect(failing.service.getProgress()).toMatchObject({
      phase: 'error',
      active: false,
      message: 'spawn failed'
    })
  })

  it('imports single files, counts duplicates and skips invalid paths', async () => {
    const root = tempDir()
    const wav = join(root, 'sine.wav')
    const text = join(root, 'notes.txt')
    writeWav(wav)
    writeFileSync(text, 'not audio')
    const { service } = createService()

    const result = await service.importPaths([wav, text, ''])
    expect(result).toMatchObject({
      added: 1,
      duplicates: 0,
      filesImported: 1,
      filesSkipped: 2,
      scan: null
    })
    expect(result.trackIds).toHaveLength(1)
    expect(result.directories).toHaveLength(0)
    const duplicate = await service.importPaths([wav])
    expect(duplicate).toMatchObject({
      added: 0,
      duplicates: 1,
      filesImported: 1,
      filesSkipped: 0,
      scan: null
    })
    expect(duplicate.trackIds).toEqual(result.trackIds)
  })

  it('imports directories through the worker and reports added and duplicate tracks', async () => {
    const root = tempDir()
    const { service, workers } = createService({
      autoScan: (worker, data) => {
        for (const scanRoot of data.roots) {
          const track = makeTrack(join(scanRoot.path, 'auto.wav'), scanRoot.directoryId, {
            title: 'Auto'
          })
          worker.emitMessage({ type: 'tracks', tracks: [track] })
          worker.emitMessage({
            type: 'directory-done',
            directoryId: scanRoot.directoryId,
            lastScannedAt: 88,
            complete: true
          })
        }
        worker.emitMessage({
          type: 'done',
          cancelled: false,
          filesScanned: 1,
          tracksFound: 1,
          errors: 0,
          startedAt: 1,
          finishedAt: 2
        })
      }
    })

    const first = await service.importPaths([root])
    expect(first).toMatchObject({
      added: 1,
      duplicates: 0,
      filesImported: 0,
      filesSkipped: 0
    })
    expect(first.scan?.phase).toBe('completed')
    expect(first.directories).toHaveLength(1)
    expect(first.trackIds).toHaveLength(1)
    expect(workers).toHaveLength(1)

    const second = await service.importPaths([root])
    expect(second).toMatchObject({ added: 0, duplicates: 1, trackIds: first.trackIds })
    expect(workers).toHaveLength(2)
  })

  it('rejects library mutations while a scan is active', async () => {
    const root = tempDir()
    const { service, workers } = createService()
    await service.addDirectories([root])
    service.startScan()
    const worker = workers[0]
    if (!worker) throw new Error('worker was not created')

    await expect(service.importPaths([root])).rejects.toThrow('Library scan is already running')
    await expect(service.addDirectories([root])).rejects.toThrow('Library scan is already running')
    expect(() => service.removeDirectory(1)).toThrow('Library scan is already running')
    worker.emitMessage({
      type: 'done',
      cancelled: false,
      filesScanned: 0,
      tracksFound: 0,
      errors: 0,
      startedAt: 1,
      finishedAt: 2
    })
  })

  it('adds and removes directories, validates input and handles empty scans', async () => {
    const rootA = tempDir()
    const rootB = tempDir()
    const file = join(rootA, 'notes.txt')
    writeFileSync(file, 'x')
    const { service } = createService()
    expect(service.startScan().phase).toBe('completed')

    const changed = vi.fn()
    service.onChanged(changed)
    const added = await service.addDirectories([rootA, rootA, rootB])
    expect(added).toHaveLength(2)
    expect(changed).toHaveBeenCalledTimes(1)
    await expect(service.addDirectories([file])).rejects.toThrow('Not a directory')
    expect(await service.addDirectories([])).toEqual([])
    expect(service.startScan([]).phase).toBe('completed')

    service.removeDirectory(added[0]?.id ?? -1)
    expect(service.getDirectories()).toHaveLength(1)
    expect(changed).toHaveBeenCalledTimes(2)
  })
})
