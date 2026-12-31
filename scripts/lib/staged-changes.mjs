import { spawnSync } from 'node:child_process'
import { parseStagedE2EChanges } from '../precommit-e2e-selection.mjs'

/** The staged paths with their git status, both sides of a rename included. */
export function readStagedChanges() {
  const staged = spawnSync('git', ['diff', '--cached', '--name-status', '-z'], { encoding: 'utf8' })
  if (staged.error || staged.status !== 0) {
    throw staged.error ?? new Error(staged.stderr || 'Failed to list staged changes.')
  }
  return parseStagedE2EChanges(staged.stdout)
}

/**
 * What the staged file gates work on. `files` can be read; a deleted path, and the old one of a
 * move, is only in `deleted`. Nothing at all is staged when both are empty.
 */
export function readStagedFiles() {
  const paths = { files: new Set(), deleted: new Set() }
  for (const { path, status } of readStagedChanges()) {
    paths[status === 'D' ? 'deleted' : 'files'].add(path)
  }
  return { files: [...paths.files], deleted: [...paths.deleted] }
}
