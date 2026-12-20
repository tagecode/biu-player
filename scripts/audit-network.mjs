#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const sourceRoots = ['src/main', 'src/preload', 'src/renderer/src', 'src/shared'].map((path) =>
  join(root, path)
)

const FORBIDDEN_PATTERNS = [
  { label: 'fetch()', pattern: /\bfetch\s*\(/ },
  { label: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ },
  { label: 'WebSocket', pattern: /\bWebSocket\b/ },
  { label: 'EventSource', pattern: /\bEventSource\b/ },
  { label: 'navigator.sendBeacon', pattern: /\bnavigator\.sendBeacon\b/ },
  { label: 'net.request/connect/fetch', pattern: /\bnet\.(request|connect|fetch)\s*\(/ },
  { label: 'http(s).request/get', pattern: /\bhttps?\.(request|get)\s*\(/ },
  { label: 'electron-updater', pattern: /\belectron-updater\b/ },
  { label: 'autoUpdater', pattern: /\bautoUpdater\b/ }
]

const files = []

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      walk(path)
      continue
    }
    if (!entry.isFile()) continue
    if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) continue
    files.push(path)
  }
}

for (const sourceRoot of sourceRoots) {
  walk(sourceRoot)
}
files.sort()

const violations = []

for (const file of files) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  lines.forEach((line, index) => {
    for (const { label, pattern } of FORBIDDEN_PATTERNS) {
      if (pattern.test(line)) {
        violations.push(`${relative(root, file)}:${index + 1} uses ${label}`)
      }
    }
  })
}

const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
for (const section of ['dependencies', 'devDependencies']) {
  if (Object.prototype.hasOwnProperty.call(manifest[section] ?? {}, 'electron-updater')) {
    violations.push(`package.json:${section} contains electron-updater`)
  }
}

if (violations.length > 0) {
  console.error('Network audit failed:')
  for (const violation of violations) console.error(`  - ${violation}`)
  process.exit(1)
}

console.log(`Network audit passed: ${files.length} source files contain no outbound API usage.`)
