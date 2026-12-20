#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { createHash } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const GENERATED_FILES = new Set(['SHA256SUMS', 'release-manifest.json'])

function collectArtifacts(directory) {
  const files = []

  function walk(current) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        walk(path)
        continue
      }
      if (!entry.isFile()) continue
      if (current === directory && GENERATED_FILES.has(entry.name)) continue
      files.push(path)
    }
  }

  walk(directory)
  return files.sort((left, right) => left.localeCompare(right))
}

function hashFile(path) {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolveHash(hash.digest('hex')))
  })
}

export async function generateReleaseChecksums(directory, tag = '') {
  const target = resolve(directory)
  if (!existsSync(target) || !statSync(target).isDirectory()) {
    throw new Error(`Artifact directory does not exist: ${target}`)
  }

  const files = collectArtifacts(target)
  if (files.length === 0) {
    throw new Error(`No release artifacts found in: ${target}`)
  }

  const artifacts = []
  for (const file of files) {
    artifacts.push({
      name: relative(target, file).split(sep).join('/'),
      sizeBytes: statSync(file).size,
      sha256: await hashFile(file)
    })
  }

  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  const manifest = {
    schemaVersion: 1,
    tag,
    version,
    generatedAt: new Date().toISOString(),
    commit: process.env.GITHUB_SHA ?? null,
    artifacts
  }

  const checksumLines = artifacts.map((artifact) => `${artifact.sha256}  ${artifact.name}`)
  writeFileSync(join(target, 'SHA256SUMS'), `${checksumLines.join('\n')}\n`)
  writeFileSync(join(target, 'release-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

  return { target, artifacts, checksumFile: join(target, 'SHA256SUMS'), manifest }
}

async function main() {
  const directory = process.argv[2] ?? 'artifacts'
  const tag = process.argv[3] ?? process.env.GITHUB_REF_NAME ?? ''
  const result = await generateReleaseChecksums(directory, tag)
  console.info(`[release] hashed ${result.artifacts.length} artifact(s) in ${result.target}`)
  console.info(`[release] wrote ${result.checksumFile}`)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
