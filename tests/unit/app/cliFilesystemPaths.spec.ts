// @vitest-environment node
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture } from './cliIdentity.helpers'

const here = (relative: string) => pathToFileURL(path.resolve(process.cwd(), relative)).href

it.each([
  [['fs', 'ls', 'src'], 'filesystem.readDirectory', here('src')],
  [['fs', 'ls', '.'], 'filesystem.readDirectory', here('.')],
  [['fs', 'stat', '/repo/a b#1.txt'], 'filesystem.stat', 'file:///repo/a%20b%231.txt'],
  [['fs', 'read', '--uri', 'README.md'], 'filesystem.readFileText', here('README.md')],
  [['fs', 'read', 'file:///repo/README.md'], 'filesystem.readFileText', 'file:///repo/README.md'],
])('%j sends a file URI made from the path', async (argv, operation, uri) => {
  const f = identityFixture(false)
  f.values[operation] = operation === 'filesystem.readDirectory' ? { entries: [] } : {}
  expect(await run(argv, f.io)).toBe(0)
  expect(f.requests.at(-1)).toMatchObject({ id: operation, payload: { uri } })
})

it('fs write takes a relative path and reports the URI it wrote', async () => {
  const f = identityFixture(false)
  f.values['filesystem.writeFileText'] = null
  expect(await run(['fs', 'write', 'notes.txt', '--content', 'hello'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual({ uri: here('notes.txt'), bytes: 5 })
})

it.each([
  [['fs', 'read'], 'Missing the path'],
  [['fs', 'read', 'a.txt', '--uri', 'file:///repo/a.txt'], 'once'],
])('%j is a usage error before IO', async (argv, message) => {
  const f = identityFixture(false)
  expect(await run(argv, f.io)).toBe(2)
  expect(f.error().message).toContain(message)
  expect(f.fetch).not.toHaveBeenCalled()
})

it('never resolves a bare path inside a mount: the mount needs its URI', async () => {
  const f = identityFixture(false)
  expect(await run(['fs', 'read', 'README.md', '--mount', 'mount-123456'], f.io)).toBe(2)
  expect(f.error().message).toContain('absolute file:// URI')
  // Outside OpenCove the mount list lacks its project: next is its help.
  expect(f.error().next).toEqual(['opencove mount list --help'])
  expect(f.error().hint).toContain(
    'The command for that, opencove mount list --fields mountId,rootUri, would be refused as written: Missing required option --project for "opencove mount list".',
  )
  expect(f.fetch).not.toHaveBeenCalled()
  const inside = identityFixture()
  expect(await run(['fs', 'read', 'README.md', '--mount', 'mount-123456'], inside.io)).toBe(2)
  expect(inside.error().next).toEqual(['opencove mount list --fields mountId,rootUri'])
})
