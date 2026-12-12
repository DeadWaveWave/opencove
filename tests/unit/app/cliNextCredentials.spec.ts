// @vitest-environment node
import { expect, it } from 'vitest'
import { callerWords } from '../../../src/app/cli/core/callerWords'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

/** A credential typed on the command line never reaches a `next` command (stdout or stderr). */

const SECRET = 'tok-SECRET-9f3'
const other = { id: 'space-999999', name: 'Review', directoryPath: '/repo', nodes: [] }
const note = (id: string, spaceId: string) => ({
  ...node,
  id,
  kind: 'note',
  title: `Note ${id}`,
  spaceId,
  data: { kind: 'note', text: '' },
})
const nodes = [note('node-note001', space.id), note('node-note002', other.id)]

function fixture() {
  const f = identityFixture(true)
  f.values['space.list'] = { projectId: project.id, spaces: [space, other] }
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    if (body?.id === 'node.list') {
      f.requests.push(body)
      const spaceId = body.payload?.space?.spaceId ?? null
      const value = {
        projectId: project.id,
        spaceId,
        revision: 7,
        nodes: nodes
          .filter(entry => !body.payload?.kind || entry.kind === body.payload.kind)
          .filter(entry => spaceId === null || entry.spaceId === spaceId),
      }
      return new Response(JSON.stringify({ ok: true, value }))
    }
    if (body?.id === 'node.delete') {
      const error = {
        code: 'common.invalid_input',
        debugMessage: 'Deleting your own node would close you. Nothing was changed.',
        details: { reason: 'including_self_required', nodeId: node.id },
      }
      return new Response(JSON.stringify({ ok: false, error }))
    }
    return original(url, init)
  }
  let err = ''
  f.io.stderr.write = text => {
    err += text
  }
  return { ...f, err: () => err }
}

it.each([
  // stdout: a scoped list with matches elsewhere
  [['node', 'list', '--kind', 'note', '--space', other.id, '--token', SECRET]],
  [['node', 'list', '--kind', 'note', '--space', other.id, `--token=${SECRET}`]],
  // stdout: a bulk write that left matches elsewhere
  [
    [
      'node',
      'update',
      '--kind',
      'note',
      '--space',
      other.id,
      '--color',
      'red',
      '--all',
      '--dry-run',
      '--token',
      SECRET,
    ],
  ],
  // stderr: --all on a list
  [['node', 'list', '--all', '--token', SECRET]],
  // stderr: a misspelt option
  [['node', 'get', `--token=${SECRET}`, '--nod', 'node-note001']],
  // stderr: several targets on a one-target command
  [['node', 'get', 'node-note001', 'node-note002', '--token', SECRET]],
  // stderr: a name that matches nothing
  [['node', 'get', '--node', 'Missing', '--token', SECRET]],
  // stderr: deleting the caller's own node
  [['node', 'delete', '--node', '@self', '--token', SECRET]],
])('%j keeps the token out of every next command', async argv => {
  const f = fixture()
  await run(argv, f.io)
  const printed = f.out() + f.err()
  expect(printed).toContain('opencove ')
  expect(printed).not.toContain(SECRET)
})

it('callerWords drops --token in every spelling and keeps everything else', () => {
  expect(
    callerWords([
      'node',
      'list',
      '--token',
      SECRET,
      '--endpoint',
      'http://host:1',
      `--token=${SECRET}`,
      '--',
      '--token',
      'literal',
    ]),
  ).toEqual(['node', 'list', '--endpoint', 'http://host:1', '--', '--token', 'literal'])
})
