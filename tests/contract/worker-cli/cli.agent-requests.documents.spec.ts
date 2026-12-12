import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'
import { MAIN, REVIEW, projectId, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

test('"Put the README on the canvas next to you" opens the file itself as a document window', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const readme = join(worker.workspace, 'README.md')
    await writeFile(readme, '# Readme\n')
    await mkdir(join(worker.workspace, 'src'), { recursive: true })

    const created = await cli.run(['node', 'create', 'document', 'README.md', '--near', '@self'])
    expect(created.status, created.stderr).toBe(0)
    const node = created.json().node
    expect(node).toMatchObject({
      kind: 'document',
      title: 'README.md',
      spaceId: MAIN,
      data: { kind: 'document', path: readme, uri: pathToFileURL(readme).href },
    })

    const read = await cli.run(['node', 'get', node.id, '--fields', 'data.path'])
    expect(read.status, read.stderr).toBe(0)
    expect(read.json()).toEqual({ node: { data: { path: readme } } })

    const listed = await cli.run(['node', 'list', '--kind', 'document'])
    expect(listed.json().nodes).toEqual([
      expect.objectContaining({ id: node.id, data: { kind: 'document', path: readme } }),
    ])

    const tree = await cli.run(['tree'])
    expect(tree.status, tree.stderr).toBe(0)
    expect(tree.stdout).toMatch(/document\s+README\.md/)

    const found = await cli.run(['search', 'README'])
    expect(found.json().matches).toEqual([
      expect.objectContaining({ id: node.id, kind: 'document', field: 'title' }),
    ])

    const moved = await cli.run(['node', 'move', node.id, '--to', REVIEW])
    expect(moved.status, moved.stderr).toBe(0)
    expect(moved.json()).toMatchObject({ changed: true, nodes: [{ id: node.id, spaceId: REVIEW }] })

    const folder = await cli.run(['node', 'create', 'folder', 'src', '--space', REVIEW, '-q'])
    expect(folder.status, folder.stderr).toBe(0)
    const folderId = folder.stdout.trim()

    const deleted = await cli.run(['node', 'delete', '--node', node.id, '--node', folderId])
    expect(deleted.status, deleted.stderr).toBe(0)
    expect(deleted.json()).toMatchObject({ changed: 2, failed: 0 })
  })
})

test('a document for a missing, wrong-kind or unapproved path is refused and nothing is written', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'opencove-docnode-outside-'))
  try {
    await writeFile(join(outside, 'secret.md'), 'secret\n')
    await withAgentRequest({}, async ({ worker, cli }) => {
      await mkdir(join(worker.workspace, 'src'), { recursive: true })
      const note = await cli.run(['node', 'create', 'note', '--near', '@self', '-q'])
      expect(note.status, note.stderr).toBe(0)

      const missing = await cli.run(['node', 'create', 'document', 'missing.md'])
      expect(missing.status).toBe(2)
      expect(missing.error()).toMatchObject({
        message: expect.stringContaining('Nothing was changed.'),
        next: [`opencove fs ls --uri ${pathToFileURL(worker.workspace).href}`],
      })

      const directory = await cli.run(['node', 'create', 'document', 'src'])
      expect(directory.status).toBe(2)
      expect(directory.error().next).toEqual([
        `opencove node create folder ${join(worker.workspace, 'src')}`,
      ])

      const unapproved = await cli.run(['node', 'create', 'document', join(outside, 'secret.md')])
      expect(unapproved.status).not.toBe(0)
      expect(unapproved.error()).toMatchObject({ code: 'common.approved_path_required' })

      const documents = await cli.run([
        'node',
        'list',
        '--kind',
        'document',
        '--project',
        projectId,
      ])
      expect(documents.json().nodes).toEqual([])
    })
  } finally {
    await rm(outside, { recursive: true, force: true })
  }
})

test('a collaborator agent may open a document window as it may create a note', async () => {
  await withAgentRequest(
    { settings: { agentControlLevel: 'collaborator' } },
    async ({ worker, cli }) => {
      await writeFile(join(worker.workspace, 'NOTES.md'), 'Notes\n')
      const note = await cli.run(['node', 'create', 'note', '--near', '@self', '-q'])
      expect(note.status, note.stderr).toBe(0)
      const document = await cli.run(['node', 'create', 'document', 'NOTES.md', '--near', '@self'])
      expect(document.status, document.stderr).toBe(0)
    },
  )
})
