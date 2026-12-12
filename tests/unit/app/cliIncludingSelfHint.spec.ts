// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

/** The self-protection refusal's hint describes the verb that was refused. */

const refusal = {
  ok: false,
  error: {
    code: 'common.invalid_input',
    debugMessage: 'The selection contains your own node. Nothing was changed.',
    details: { reason: 'including_self_required', nodeId: node.id },
  },
}
const running = {
  ...node,
  data: {},
  frame: { x: 0, y: 0, width: 200, height: 160 },
  terminal: {
    state: 'running',
    sessionId: 'session-self',
    exitCode: null,
    startedAt: null,
    endedAt: null,
    command: null,
  },
}

it.each([
  [
    ['node', 'delete', '--node', '@self'],
    'node.delete',
    'Preview what it would remove with --dry-run',
  ],
  [
    ['terminal', 'stop', '--node', '@self'],
    'session.stopNode',
    'Preview what it would stop with --dry-run',
  ],
  [
    ['space', 'archive', '--space', space.id],
    'space.archive',
    'Preview what it would archive with --dry-run',
  ],
  [
    ['project', 'remove', '--project', project.id],
    'project.remove',
    'Preview what it would remove with --dry-run',
  ],
])('%j: the hint names what the verb would do', async (argv, operation, hint) => {
  const f = identityFixture(true)
  f.values['node.get'] = { node: running }
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    return body?.id === operation ? new Response(JSON.stringify(refusal)) : original(url, init)
  }
  expect(await run(argv, f.io)).toBe(2)
  expect(f.error()).toMatchObject({ code: 'common.invalid_input' })
  expect(f.error().hint).toBe(`${hint} before you repeat it.`)
  expect(f.error().next[0]).toMatch(
    new RegExp(`^opencove ${argv.slice(0, 2).join(' ')} .* --including-self$`),
  )
})
