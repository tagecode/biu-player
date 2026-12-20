import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../../scripts/check-i18n.mjs', import.meta.url))
const cwd = fileURLToPath(new URL('../..', import.meta.url))

describe('i18n source scan', () => {
  it('passes for the renderer sources', () => {
    expect(() => execFileSync(process.execPath, [script], { cwd, stdio: 'pipe' })).not.toThrow()
  })
})
