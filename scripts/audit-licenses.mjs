#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))

const ALLOWED_LICENSES = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'Python-2.0',
  'Unlicense',
  'Zlib'
])

const REQUIRED_FILES = [
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'licenses/chardet.LICENSE',
  'licenses/fflate.LICENSE',
  'licenses/ffmpeg/COPYING.LGPLv2.1',
  'licenses/ffmpeg/COPYING.LGPLv3',
  'engine/third_party/miniaudio/LICENSE',
  'engine/third_party/nlohmann/LICENSE.MIT'
]

const REQUIRED_RESOURCES = [
  'to: LICENSE',
  'to: THIRD_PARTY_NOTICES.md',
  'to: licenses/chardet.LICENSE',
  'to: licenses/fflate.LICENSE',
  'to: licenses/ffmpeg',
  'to: licenses/miniaudio.LICENSE',
  'to: licenses/nlohmann.MIT'
]

const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
let raw
try {
  raw = execFileSync(pnpm, ['licenses', 'list', '--prod', '--json'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe']
  })
} catch (error) {
  console.error('Failed to read production dependency licenses with pnpm.')
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}

const groups = JSON.parse(raw)
const disallowed = []
let packageCount = 0
for (const [license, packages] of Object.entries(groups)) {
  packageCount += packages.length
  if (!ALLOWED_LICENSES.has(license)) {
    disallowed.push(`${license}: ${packages.map((entry) => entry.name).join(', ')}`)
  }
}

const problems = []
for (const file of REQUIRED_FILES) {
  if (!existsSync(join(root, file))) problems.push(`missing required license/source file: ${file}`)
}

const builderConfig = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
for (const resource of REQUIRED_RESOURCES) {
  if (!builderConfig.includes(resource)) {
    problems.push(`electron-builder.yml does not package ${resource.replace(/^to:\s*/, '')}`)
  }
}

if (disallowed.length > 0)
  problems.push(...disallowed.map((entry) => `disallowed license ${entry}`))
if (problems.length > 0) {
  console.error('License audit failed:')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log(
  `License audit passed: ${packageCount} production npm packages across ${Object.keys(groups).length} license types.`
)
