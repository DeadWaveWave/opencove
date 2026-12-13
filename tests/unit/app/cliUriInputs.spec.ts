// @vitest-environment node
import path from 'node:path'
import { expect, it } from 'vitest'
import { locationUri } from '../../../src/app/cli/core/uriInputs'

it.each([
  ['file:///repo/a%20b.txt', 'file:///repo/a%20b.txt'],
  ['file:relative', 'file:relative'],
  ['https://example.com/file', 'https://example.com/file'],
])('passes a URI on unchanged: %s', (value, uri) => {
  expect(locationUri(value, '/work')).toBe(uri)
})

it.each([
  ['/repo/a b#1%.txt', 'file:///repo/a%20b%231%25.txt'],
  ['/repo/naïve/日本.md', 'file:///repo/na%C3%AFve/%E6%97%A5%E6%9C%AC.md'],
  ['notes/a b.txt', 'file:///work/notes/a%20b.txt'],
  ['./src/../README.md', 'file:///work/README.md'],
  ['.', 'file:///work'],
])('makes a POSIX path a file URI, a relative one from the working directory: %s', (value, uri) => {
  expect(locationUri(value, '/work', path.posix)).toBe(uri)
})

// A path names its file by every character: a space at either end is part of the name.
it.each([
  ['draft.txt ', 'file:///work/draft.txt%20'],
  [' draft.txt', 'file:///work/%20draft.txt'],
  ['notes/draft.txt  ', 'file:///work/notes/draft.txt%20%20'],
  ['/repo/draft.txt ', 'file:///repo/draft.txt%20'],
  [' ', 'file:///work/%20'],
])('keeps the spaces at the ends of a path: %j', (value, uri) => {
  expect(locationUri(value, '/work', path.posix)).toBe(uri)
  expect(locationUri(value, '/work', path.posix)).not.toBe(
    locationUri(value.trim(), '/work', path.posix),
  )
})

it('keeps a trailing space in a Windows path', () => {
  expect(locationUri('C:\\repo\\draft.txt ', '/work', path.posix)).toBe(
    'file:///C:/repo/draft.txt%20',
  )
})

// A URI holds no raw space: one in a name is written %20, so one at its ends is not part of it.
it.each([
  [' file:///repo/a.txt', 'file:///repo/a.txt'],
  ['file:///repo/a.txt ', 'file:///repo/a.txt'],
  ['file:///repo/a.txt%20', 'file:///repo/a.txt%20'],
])('reads a URI without the spaces around it: %j', (value, uri) => {
  expect(locationUri(value, '/work', path.posix)).toBe(uri)
})

it.each([
  ['C:\\Users\\dev\\a b.txt', 'file:///C:/Users/dev/a%20b.txt'],
  ['\\\\server\\share\\a b.txt', 'file://server/share/a%20b.txt'],
  ['src\\a#b.txt', 'file:///C:/work/src/a%23b.txt'],
])('makes a Windows path a file URI: %s', (value, uri) => {
  expect(locationUri(value, 'C:\\work', path.win32)).toBe(uri)
})

it('keeps a Windows absolute path in its own flavour on a POSIX CLI, and a POSIX one on Windows', () => {
  expect(locationUri('C:\\repo\\a.txt', '/work', path.posix)).toBe('file:///C:/repo/a.txt')
  expect(locationUri('/repo/a.txt', 'C:\\work', path.win32)).toBe('file:///repo/a.txt')
})
