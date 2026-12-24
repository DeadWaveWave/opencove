import { readFile, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'
import { withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

test('fs commands take a path from the working directory; the grant rules see the same URI', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    // The CLI runs in the project folder: a relative path is a file there.
    const written = await cli.run(['fs', 'write', 'notes.txt', '--content', 'Draft'])
    expect(written.status, written.stderr).toBe(0)
    const uri = pathToFileURL(join(worker.workspace, 'notes.txt')).href
    expect(written.json()).toEqual({ uri, bytes: 5 })
    const read = await cli.run(['fs', 'read', join(worker.workspace, 'notes.txt')])
    expect(read.status, read.stderr).toBe(0)
    expect(read.json().content).toBe('Draft')
    const listed = await cli.run(['fs', 'ls', '.', '--fields', 'name'])
    expect(listed.status, listed.stderr).toBe(0)
    expect(listed.json().entries).toContainEqual({ name: 'notes.txt' })

    // Outside the approved roots (the Worker approves the case folder, the project's parent) a
    // path is refused exactly as its URI is.
    const outside = join(dirname(worker.root), `outside-${randomUUID()}.txt`)
    await writeFile(outside, 'Private\n')
    try {
      const byPath = await cli.run(['fs', 'read', outside])
      const byUri = await cli.run(['fs', 'read', '--uri', pathToFileURL(outside).href])
      expect(byPath.status).not.toBe(0)
      expect(byPath.status).toBe(byUri.status)
      expect(byPath.error()).toEqual(byUri.error())
      expect(byPath.stdout).toBe('')
    } finally {
      await rm(outside, { force: true })
    }
  })
})

test('a path names its file by every character: a name that ends in a space is another file', async () => {
  test.skip(process.platform === 'win32', 'Windows drops a space at the end of a file name')
  await withAgentRequest({}, async ({ worker, cli }) => {
    const draft = join(worker.workspace, 'draft.txt')
    await writeFile(draft, 'Original')

    const written = await cli.run(['fs', 'write', 'draft.txt ', '--content', 'New draft'])
    expect(written.status, written.stderr).toBe(0)
    expect(written.json()).toEqual({ uri: pathToFileURL(`${draft} `).href, bytes: 9 })
    expect(await readFile(draft, 'utf8')).toBe('Original')
    expect(await readFile(`${draft} `, 'utf8')).toBe('New draft')

    // Each name reads its own file back.
    const spaced = await cli.run(['fs', 'read', 'draft.txt '])
    expect(spaced.status, spaced.stderr).toBe(0)
    expect(spaced.json().content).toBe('New draft')
    const plain = await cli.run(['fs', 'read', 'draft.txt'])
    expect(plain.status, plain.stderr).toBe(0)
    expect(plain.json().content).toBe('Original')

    // An empty location names nothing: never the working directory.
    const empty = await cli.run(['fs', 'write', '', '--content', 'x'])
    expect(empty.status).toBe(2)
    expect(empty.error().message).toContain('The location is empty')
    expect(await readFile(draft, 'utf8')).toBe('Original')
  })
})
test('node create document opens the file whose name ends in a space, not its neighbour', async () => {
  test.skip(process.platform === 'win32', 'Windows drops a space at the end of a file name')
  await withAgentRequest({}, async ({ worker, cli }) => {
    const plain = join(worker.workspace, 'notes.md')
    const spaced = `${plain} `
    await writeFile(plain, 'Plain')
    await writeFile(spaced, 'Spaced')

    const created = await cli.run(['node', 'create', 'document', 'notes.md ', '--near', '@self'])
    expect(created.status, created.stderr).toBe(0)
    expect(created.json().node).toMatchObject({
      kind: 'document',
      data: { kind: 'document', path: spaced, uri: pathToFileURL(spaced).href },
    })
  })
})
