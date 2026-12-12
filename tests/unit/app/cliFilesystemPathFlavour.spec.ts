// @vitest-environment node
import path from 'node:path'
import { expect, it } from 'vitest'
import { workerPathForTests as workerPath } from '../../../src/app/cli/commands/nodeCreateFilesystem'

/** A CLI on either platform: its own path module and working directory. */
const clis = [
  { name: 'windows', paths: path.win32, cwd: 'C:\\repo' },
  { name: 'posix', paths: path.posix, cwd: '/repo' },
] as const

it.each(clis)('sends an absolute path of any flavour as given ($name CLI)', ({ paths, cwd }) => {
  for (const absolute of [
    '/home/u/repo/README.md',
    'C:\\Users\\u\\repo\\README.md',
    'C:/Users/u/repo/README.md',
    '\\\\server\\share\\README.md',
  ]) {
    expect(workerPath(absolute, cwd, paths)).toBe(absolute)
  }
})

it.each(clis)(
  'resolves a relative path against the working directory ($name CLI)',
  ({ paths, cwd }) => {
    expect(workerPath('docs/README.md', cwd, paths)).toBe(paths.join(cwd, 'docs', 'README.md'))
    expect(workerPath('./README.md', cwd, paths)).toBe(paths.join(cwd, 'README.md'))
    expect(workerPath('../other', cwd, paths)).toBe(paths.resolve(cwd, '..', 'other'))
  },
)
