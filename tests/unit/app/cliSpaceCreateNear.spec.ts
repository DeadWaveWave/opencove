// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const review = { id: 'space-review-1', name: 'Review', directoryPath: '/repo', nodes: [] }
const rect = { x: 824, y: 0, width: 420, height: 300 }
const placement = { near: { id: review.id, kind: 'space', name: 'Review' }, side: 'right' }

function fixture() {
  const f = identityFixture()
  f.values['space.list'] = { projectId: project.id, spaces: [space, review] }
  f.values['space.create'] = {
    projectId: project.id,
    spaceId: 'space-triage-1',
    space: { id: 'space-triage-1', name: 'Triage', directoryPath: '/repo', rect },
    dryRun: false,
    revision: 2,
    wrappedNodeIds: [],
    movedNodeIds: [],
    pushed: [],
    placement,
    warnings: [],
  }
  return f
}

function failWith(f: ReturnType<typeof fixture>, id: string, error: Record<string, unknown>) {
  const original = f.io.fetch!
  f.io.fetch = async (url, init) =>
    JSON.parse(String(init?.body)).id === id
      ? new Response(JSON.stringify({ ok: false, error }))
      : original(url, init)
}

const payload = (f: ReturnType<typeof fixture>) =>
  f.requests.find(request => request.id === 'space.create')?.payload

it.each([
  [['--near', 'Review'], { kind: 'space', spaceId: review.id }],
  [['--near', review.id], { kind: 'space', spaceId: review.id }],
  [['--near', 'Shell'], { kind: 'node', nodeId: node.id }],
  [['--near', '@self'], { kind: 'node', nodeId: node.id }],
])('space create %j sends the resolved anchor and reports the placement', async (args, near) => {
  const f = fixture()
  expect(await run(['space', 'create', '--name', 'Triage', ...args], f.io)).toBe(0)
  expect(payload(f)).toEqual({ projectId: project.id, name: 'Triage', near })
  expect(JSON.parse(f.out())).toMatchObject({ changed: true, rect, placement, pushed: [] })
})

it('reports the placement of a dry run too', async () => {
  const f = fixture()
  f.values['space.create'] = { ...(f.values['space.create'] as object), dryRun: true }
  const args = ['space', 'create', '--name', 'Triage', '--near', 'Review', '--dry-run']
  expect(await run(args, f.io)).toBe(0)
  expect(payload(f)).toMatchObject({ dryRun: true, near: { kind: 'space', spaceId: review.id } })
  expect(JSON.parse(f.out())).toMatchObject({ dryRun: true, placement, pushed: [] })
})

it('answers an unknown anchor with candidates to list, sending nothing', async () => {
  const f = fixture()
  expect(await run(['space', 'create', '--name', 'Triage', '--near', 'Nowhere'], f.io)).toBe(1)
  expect(f.error()).toMatchObject({
    message: expect.stringContaining('No space or node matches --near "Nowhere"'),
  })
  expect(payload(f)).toBeUndefined()
})

it('refuses an anchor on another level with the command without --near', async () => {
  const f = fixture()
  failWith(f, 'space.create', {
    code: 'common.invalid_input',
    debugMessage:
      'Node "Shell" is inside Space "Main"; the new Space is created at the top level of project "Project". Place it beside a root Space or a root-canvas node of that project. Nothing was changed.',
    details: { reason: 'near_wrong_level', near: { id: node.id, kind: 'node' } },
  })
  const args = ['space', 'create', '--name', 'Triage', '--near', 'Shell', '--move', 'Shell']
  expect(await run(args, f.io)).toBe(2)
  expect(f.error()).toMatchObject({
    code: 'common.invalid_input',
    message: expect.stringContaining('Nothing was changed.'),
    next: ['opencove space create --name Triage --move Shell'],
  })
})

it('refuses --near with --in for now, before connecting', async () => {
  const f = fixture()
  const args = ['space', 'create', '--name', 'Drafts', '--in', 'Review', '--near', 'Shell']
  expect(await run(args, f.io)).toBe(2)
  expect(f.error().message).toBe('--near is not available with --in yet')
  expect(f.requests.some(request => request.id.startsWith('space.create'))).toBe(false)
})

it('fails with exit 5 before sending near to a Worker without the input', async () => {
  const f = fixture()
  f.values['system.capabilities'] = {
    ...(f.values['system.capabilities'] as object),
    features: {
      ...(f.values['system.capabilities'] as { features: object }).features,
      controlSurfaceInputsV2: false,
    },
  }
  expect(await run(['space', 'create', '--name', 'Triage', '--near', 'Review'], f.io)).toBe(5)
  expect(f.error().message).toContain('--near')
  expect(payload(f)).toBeUndefined()
})
