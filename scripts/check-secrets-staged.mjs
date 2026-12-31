#!/usr/bin/env node

import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolvePnpmCommand } from './lib/pnpm-command.mjs'
import { isExcludedRepositoryPath } from './lib/repo-files.mjs'
import { readStagedFiles } from './lib/staged-changes.mjs'

const PNPM_COMMAND = resolvePnpmCommand()

const CHECKED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
  '.json',
  '.md',
  '.yml',
  '.yaml',
  '.env',
  '.sh',
  '.txt',
])

function shouldCheck(filePath) {
  if (isExcludedRepositoryPath(filePath)) {
    return false
  }

  const dotIndex = filePath.lastIndexOf('.')
  if (dotIndex === -1) {
    return false
  }

  const extension = filePath.slice(dotIndex).toLowerCase()
  return CHECKED_EXTENSIONS.has(extension)
}

function isLikelyBinary(content) {
  return content.includes('\u0000')
}

// The commit takes the staged text; the working tree can already hold another one.
function readStagedFile(filePath) {
  const result = spawnSync('git', ['show', `:${filePath}`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })

  if (result.status !== 0) {
    process.stderr.write(result.stderr || `Failed to read staged file: ${filePath}\n`)
    process.exit(1)
  }

  return result.stdout
}

const hasExplicitTargets = process.argv.length > 2
const { files: targetFiles, deleted } = hasExplicitTargets
  ? { files: process.argv.slice(2), deleted: [] }
  : readStagedFiles()
const files = targetFiles.filter(shouldCheck)

if (targetFiles.length + deleted.length === 0) {
  process.stderr.write(
    '[gate:secrets] WARNING: no staged files matched — this gate checked NOTHING and is not a pass.\n' +
      'Stage your changes first (git add -A) and confirm: git diff --cached --name-only\n',
  )
  process.exit(process.env.OPENCOVE_REQUIRE_STAGED === '1' ? 1 : 0)
}

if (files.length === 0 && !hasExplicitTargets) {
  process.stdout.write(
    `[gate:secrets] SKIPPED: this gate reads none of the ${targetFiles.length + deleted.length} staged file(s).\n`,
  )
}

let hasErrors = false

for (const file of files) {
  const content = hasExplicitTargets ? readFileSync(file, 'utf8') : readStagedFile(file)

  if (isLikelyBinary(content)) {
    continue
  }

  const result = spawnSync(PNPM_COMMAND, ['exec', 'secretlint', '--stdinFileName', file], {
    input: content,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })

  if (result.stdout) {
    process.stdout.write(result.stdout)
  }

  if (result.stderr) {
    process.stderr.write(result.stderr)
  }

  if (result.status !== 0) {
    hasErrors = true
  }
}

process.exit(hasErrors ? 1 : 0)
