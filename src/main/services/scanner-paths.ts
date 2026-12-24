import { realpathSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

function canonicalPath(path: string): string {
  const resolved = resolve(path)
  try {
    // Windows `realpathSync` keeps 8.3 short names; native realpath expands them.
    return realpathSync.native(resolved)
  } catch {
    const parent = dirname(resolved)
    if (parent === resolved) return resolved
    return join(canonicalPath(parent), basename(resolved))
  }
}

function comparablePath(path: string): string {
  const canonical = canonicalPath(path)
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical
}

/**
 * True when `directory` is one of the excluded paths or lives below one of them.
 * Excluding a folder must also exclude everything inside it.
 */
export function isExcludedDirectory(
  directory: string,
  excludedDirectories: readonly string[]
): boolean {
  const target = comparablePath(directory)

  for (const excluded of excludedDirectories) {
    if (!excluded.trim()) continue
    const base = comparablePath(excluded)
    const prefix = base.endsWith(sep) ? base : `${base}${sep}`
    if (target === base || target.startsWith(prefix)) return true
  }

  return false
}
