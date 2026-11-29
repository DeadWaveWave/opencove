#!/usr/bin/env node
// Experiment 647-S8: prints, one per line, every file outside src/ that the perf run loads:
// tests/perf/* and every file they import by a relative path, transitively (type-only imports
// included, to err on the safe side). Run from the repository root. check-pair.sh refuses a pair
// whose spike changes any of them, even inside a directory it otherwise allows.
// No dependencies; a regex reads the import specifiers, which is enough for this test code.

import fs from 'node:fs'
import path from 'node:path'

const SEED_DIR = 'tests/perf'
const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '.cjs', '.json']
const INDEXES = ['index.ts', 'index.tsx', 'index.mjs', 'index.js']
const SPECIFIER =
  /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g

const isFile = file => {
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

function resolve(fromFile, specifier) {
  const base = path.normalize(path.join(path.dirname(fromFile), specifier))
  for (const extension of EXTENSIONS) {
    if (isFile(base + extension)) {
      return base + extension
    }
  }
  for (const index of INDEXES) {
    if (isFile(path.join(base, index))) {
      return path.join(base, index)
    }
  }
  // A .js specifier that names a .ts source (TypeScript's ESM convention).
  const withoutJs = base.replace(/\.(m?js)$/, '')
  for (const extension of ['.ts', '.tsx', '.mts']) {
    if (withoutJs !== base && isFile(withoutJs + extension)) {
      return withoutJs + extension
    }
  }
  return null
}

const seen = new Set()
const unresolved = []
const queue = fs
  .readdirSync(SEED_DIR)
  .map(name => path.join(SEED_DIR, name))
  .filter(isFile)

while (queue.length > 0) {
  const file = queue.shift()
  if (seen.has(file)) {
    continue
  }
  seen.add(file)
  if (!/\.(m|c)?[jt]sx?$/.test(file)) {
    continue
  }
  const text = fs.readFileSync(file, 'utf8')
  for (const match of text.matchAll(SPECIFIER)) {
    const specifier = match[1] ?? match[2] ?? match[3] ?? match[4]
    if (!specifier.startsWith('.')) {
      continue
    }
    // src/ may differ between the sides by design; it is neither listed nor followed.
    if (path.normalize(path.join(path.dirname(file), specifier)).startsWith(`src${path.sep}`)) {
      continue
    }
    const target = resolve(file, specifier)
    if (target) {
      queue.push(target)
    } else {
      unresolved.push(`${file}: ${specifier}`)
    }
  }
}

if (unresolved.length > 0) {
  process.stderr.write(`perf-closure: unresolved relative imports:\n${unresolved.join('\n')}\n`)
  process.exit(1)
}
for (const file of [...seen].sort()) {
  process.stdout.write(`${file.split(path.sep).join('/')}\n`)
}
