import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'

export class PathBoundaryError extends Error {
  readonly code = 'PATH_OUTSIDE_ALLOWED_ROOT'

  constructor(parent: string, candidate: string) {
    super(`Path is outside allowed root: ${candidate} (root: ${parent})`)
    this.name = 'PathBoundaryError'
  }
}

export function isPathInside(parent: string, candidate: string): boolean {
  const resolvedParent = resolve(parent)
  const resolvedCandidate = resolve(candidate)
  const relativePath = relative(resolvedParent, resolvedCandidate)

  return (
    relativePath === '' ||
    (relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath))
  )
}

export function assertPathInside(parent: string, candidate: string): string {
  if (!isPathInside(parent, candidate)) {
    throw new PathBoundaryError(parent, candidate)
  }
  return resolve(candidate)
}

/**
 * Resolves symlinks before checking the boundary. Use this when an IPC caller can
 * supply a path that may traverse a symlink out of an allowed library root.
 */
export function isRealPathInside(parent: string, candidate: string): boolean {
  try {
    // Native realpath expands Windows 8.3 short names so mixed forms still compare.
    return isPathInside(realpathSync.native(parent), realpathSync.native(candidate))
  } catch {
    return false
  }
}
