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

it.each([['draft.txt '], [' draft.txt'], ['notes/draft.txt  ']])(
  'fs write %j writes the file of that name, not the name without its spaces',
  async name => {
    const f = identityFixture(false)
    f.values['filesystem.writeFileText'] = null
    expect(await run(['fs', 'write', name, '--content', 'New draft'], f.io)).toBe(0)
    const sent = f.requests.at(-1)
    expect(sent).toMatchObject({ id: 'filesystem.writeFileText', payload: { uri: here(name) } })
    expect(sent!.payload.uri).not.toBe(here(name.trim()))
    expect(decodeURIComponent(String(sent!.payload.uri))).toContain(name)
    expect(JSON.parse(f.out())).toEqual({ uri: here(name), bytes: 9 })
  },
)

it.each([
  [['fs', 'read'], 'Missing the path'],
  [['fs', 'read', 'a.txt', '--uri', 'file:///repo/a.txt'], 'once'],
  [['fs', 'write', '', '--content', 'x'], 'The location is empty'],
  [['fs', 'ls', ''], 'The location is empty'],
  [['fs', 'read', '--uri', ''], 'The location is empty'],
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
