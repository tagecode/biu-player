import { resolve, sep } from 'node:path'

function comparablePath(path: string): string {
  const resolved = resolve(path)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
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
