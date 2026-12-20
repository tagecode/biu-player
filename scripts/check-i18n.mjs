#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const rendererRoot = join(root, 'src', 'renderer', 'src')
const localesRoot = join(rendererRoot, 'locales')

const USER_FACING_ATTRIBUTES = new Set([
  'title',
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'placeholder',
  'alt',
  'label',
  'description'
])

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const WORD = /[A-Za-z\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

const files = []

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      walk(path)
      continue
    }
    if (!entry.isFile()) continue
    if (!/\.(ts|tsx)$/.test(entry.name)) continue
    if (path === localesRoot || path.startsWith(`${localesRoot}${sep}`)) continue
    files.push(path)
  }
}

walk(rendererRoot)
files.sort()

const violations = []

function report(sourceFile, node, message) {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
  violations.push(`${relative(root, sourceFile.fileName)}:${position.line + 1} ${message}`)
}

function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isJsxExpression(node) && node.expression) {
    if (
      ts.isStringLiteral(node.expression) ||
      ts.isNoSubstitutionTemplateLiteral(node.expression)
    ) {
      return node.expression.text
    }
  }
  return null
}

for (const file of files) {
  const sourceText = readFileSync(file, 'utf8')
  const sourceFile = ts.createSourceFile(
    file,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )

  function visit(node) {
    if (ts.isJsxText(node)) {
      const text = node.text.replace(/\s+/g, ' ').trim()
      if (text && WORD.test(text)) report(sourceFile, node, `hardcoded JSX text: "${text}"`)
      ts.forEachChild(node, visit)
      return
    }

    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sourceFile)
      if (USER_FACING_ATTRIBUTES.has(name) && node.initializer) {
        const text = literalText(node.initializer)
        if (text !== null && text.trim() && WORD.test(text)) {
          report(sourceFile, node, `hardcoded ${name}: "${text.trim()}"`)
        }
      }
    }

    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      node.parent &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent)) &&
      (ts.isStringLiteral(node.expression) || ts.isNoSubstitutionTemplateLiteral(node.expression))
    ) {
      const text = node.expression.text.trim()
      if (text && WORD.test(text)) {
        report(sourceFile, node, `hardcoded JSX child string: "${text}"`)
      }
    }

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const isUserFacingAttribute =
        node.parent &&
        ts.isJsxAttribute(node.parent) &&
        node.parent.initializer === node &&
        USER_FACING_ATTRIBUTES.has(node.parent.name.getText(sourceFile))
      const isJsxChildLiteral =
        node.parent && ts.isJsxExpression(node.parent) && node.parent.expression === node
      if (!isUserFacingAttribute && !isJsxChildLiteral && CJK.test(node.text)) {
        report(sourceFile, node, `hardcoded CJK string: "${node.text.replace(/\s+/g, ' ').trim()}"`)
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
}

if (violations.length > 0) {
  console.error(
    `i18n scan failed (${violations.length} issue${violations.length === 1 ? '' : 's'}):`
  )
  for (const violation of violations) console.error(` - ${violation}`)
  process.exit(1)
}

console.log(`i18n scan passed: checked ${files.length} renderer source files.`)
