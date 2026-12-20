import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import type { Dirent } from 'node:fs'
import type { CrashNotice, CrashSource } from '@shared/diagnostics'
import type { AppPaths } from './app-paths'

const CRASH_NOTICE_FILE = 'last-crash.json'
const DUMPS_MANIFEST_FILE = 'notified-crash-dumps.json'
const MAX_DUMP_DEPTH = 4
const SOURCES = new Set<CrashSource>(['main', 'renderer', 'child'])

type CrashPaths = Pick<AppPaths, 'dataDir' | 'crashDumpsDir'>

export interface CrashDumpFile {
  path: string
  bytes: number
}

function parseCrashNotice(value: unknown): CrashNotice | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (!SOURCES.has(record.source as CrashSource)) return null
  if (typeof record.reason !== 'string' || record.reason.length === 0) return null
  if (typeof record.at !== 'number' || !Number.isFinite(record.at)) return null

  const notice: CrashNotice = {
    source: record.source as CrashSource,
    reason: record.reason,
    at: record.at
  }
  if (typeof record.processType === 'string') notice.processType = record.processType
  if (typeof record.exitCode === 'number' && Number.isFinite(record.exitCode)) {
    notice.exitCode = record.exitCode
  }
  return notice
}

function crashNoticePath(paths: CrashPaths): string {
  return join(paths.dataDir, CRASH_NOTICE_FILE)
}

function crashDumpManifestPath(paths: CrashPaths): string {
  return join(paths.dataDir, DUMPS_MANIFEST_FILE)
}

export function writeCrashNotice(
  paths: CrashPaths,
  notice: Omit<CrashNotice, 'at'> & { at?: number }
): void {
  mkdirSync(paths.dataDir, { recursive: true })
  const target = crashNoticePath(paths)
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`
  const payload: CrashNotice = { ...notice, at: notice.at ?? Date.now() }
  try {
    writeFileSync(temporary, JSON.stringify(payload), 'utf8')
    renameSync(temporary, target)
  } catch (error) {
    try {
      rmSync(temporary, { force: true })
    } catch {
      // Best effort cleanup only.
    }
    throw error
  }
}

export function consumeCrashNotice(paths: CrashPaths): CrashNotice | null {
  const target = crashNoticePath(paths)
  let raw: string
  try {
    raw = readFileSync(target, 'utf8')
  } catch {
    return null
  }

  try {
    const notice = parseCrashNotice(JSON.parse(raw))
    if (notice) return notice
  } catch {
    // Corrupt marker: drop it below.
  } finally {
    try {
      rmSync(target, { force: true })
    } catch {
      // A leftover marker is harmless; next start will try again.
    }
  }
  return null
}

function walkDumps(directory: string, root: string, depth: number, output: CrashDumpFile[]): void {
  if (depth > MAX_DUMP_DEPTH) return
  let entries: Dirent[]
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) {
      walkDumps(full, root, depth + 1, output)
      continue
    }
    if (!entry.isFile() || !/\.dmp(\.gz)?$/i.test(entry.name)) continue
    let bytes: number
    try {
      bytes = statSync(full).size
    } catch {
      continue
    }
    output.push({ path: relative(root, full).split(sep).join('/'), bytes })
  }
}

export function listCrashDumpFiles(crashDumpsDir: string): CrashDumpFile[] {
  const files: CrashDumpFile[] = []
  walkDumps(crashDumpsDir, crashDumpsDir, 0, files)
  return files.sort((left, right) => left.path.localeCompare(right.path))
}

function readDumpManifest(path: string): string[] {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as unknown
    if (!Array.isArray(value)) return []
    return value.filter((item): item is string => typeof item === 'string')
  } catch {
    return []
  }
}

/**
 * Returns crash dump files that were not present at the previous start, then
 * records the current set. The manifest itself lives beside config.json so it
 * survives normal user-data moves.
 */
export function consumeNewCrashDumps(paths: CrashPaths): CrashDumpFile[] {
  const dumps = listCrashDumpFiles(paths.crashDumpsDir)
  const manifest = crashDumpManifestPath(paths)
  const known = new Set(readDumpManifest(manifest))
  const fresh = dumps.filter((dump) => !known.has(dump.path))

  if (dumps.length > 0) {
    try {
      mkdirSync(dirname(manifest), { recursive: true })
      writeFileSync(manifest, JSON.stringify(dumps.map((dump) => dump.path)), 'utf8')
    } catch {
      // If the manifest cannot be persisted the notice may repeat; never throw.
    }
  }

  return fresh
}

export function detectStartupCrash(paths: CrashPaths): CrashNotice | null {
  const notice = consumeCrashNotice(paths)
  const freshDumps = consumeNewCrashDumps(paths)
  if (notice) return notice
  if (freshDumps.length > 0) {
    return { source: 'main', reason: 'unexpected-exit', at: Date.now() }
  }
  return null
}
