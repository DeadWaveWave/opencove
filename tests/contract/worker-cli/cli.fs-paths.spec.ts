import { rm, writeFile } from 'node:fs/promises'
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
