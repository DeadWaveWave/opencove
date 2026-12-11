// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project } from './cliIdentity.helpers'

const second = { id: 'project-654321', name: 'Other', path: '/other', activeSpaceId: null }

function fixture(inside = true) {
  const f = identityFixture(inside)
  f.values['project.list'] = { activeProjectId: project.id, projects: [project, second] }
  return f
}

const payloads = (f: ReturnType<typeof fixture>, id: string) =>
  f.requests.filter(request => request.id === id).map(request => request.payload)

it('renames the project of the caller by default and any project by selector', async () => {
  const f = fixture()
  f.values['project.rename'] = {
    changed: true,
    revision: 3,
    id: project.id,
    name: 'App',
    previousName: 'Project',
    warnings: [],
  }
  expect(await run(['project', 'rename', '--name', 'App'], f.io)).toBe(0)
  expect(await run(['project', 'rename', '--project', 'Other', '--name', ' New '], f.io)).toBe(0)
  expect(payloads(f, 'project.rename')).toEqual([
    { projectId: project.id, name: 'App' },
    { projectId: second.id, name: ' New ' },
  ])
  expect(JSON.parse(f.out().split('\n')[0])).toMatchObject({ changed: true, revision: 3 })
})

it('rejects a blank name before connecting and a missing project outside OpenCove', async () => {
  const f = fixture(false)
  expect(await run(['project', 'rename', '--project', 'Other', '--name', ' '], f.io)).toBe(2)
  expect(await run(['project', 'rename', '--name', 'X'], f.io)).toBe(2)
  expect(f.requests).toEqual([])
})

it('removes only an explicit project and passes the flags', async () => {
  const f = fixture()
  f.values['project.remove'] = { changed: true, dryRun: false, runtimeCleanup: { ok: true } }
  expect(await run(['project', 'remove'], f.io)).toBe(2)
  expect(await run(['project', 'remove', '--project', 'Other', '--dry-run'], f.io)).toBe(0)
  expect(await run(['project', 'remove', '--project', 'Other'], f.io)).toBe(0)
  expect(await run(['project', 'remove', '--project', '@self', '--including-self'], f.io)).toBe(0)
  expect(payloads(f, 'project.remove')).toEqual([
    { projectId: second.id, dryRun: true },
    { projectId: second.id },
    { projectId: project.id, includingSelf: true },
  ])
})

it('turns the Worker refusal for the own project into a next step', async () => {
  const f = fixture()
  f.fetch.mockImplementation(async (_url: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body))
    return new Response(
      JSON.stringify(
        request.id === 'project.remove'
          ? {
              ok: false,
              error: {
                code: 'common.invalid_input',
                debugMessage:
                  'Project "Project" contains your own node; removing it would close you. Nothing was changed.',
                details: { reason: 'including_self_required', projectId: project.id },
              },
            }
          : { ok: true, value: f.values[request.id] ?? {} },
      ),
    )
  })
  expect(await run(['project', 'remove', '--project', '@self'], f.io)).toBe(2)
  expect(f.out()).toBe('')
  const error = f.error()
  expect(error.code).toBe('common.invalid_input')
  expect(error.message).toContain('Nothing was changed')
  expect(error.next).toEqual(['opencove project remove --project "@self" --including-self'])
  expect(error.hint).toContain('--dry-run')
})

it('composes project get from existing reads', async () => {
  const f = fixture()
  const nodes = [
    { id: 'a', kind: 'terminal', spaceId: 's' },
    { id: 'b', kind: 'note', spaceId: 's' },
    { id: 'c', kind: 'note', spaceId: null },
  ]
  f.values['space.list'] = { projectId: second.id, spaces: [{ id: 's' }, { id: 't' }] }
  f.values['node.list'] = { projectId: second.id, nodes }
  f.values['mount.list'] = {
    projectId: second.id,
    mounts: [{ mountId: 'm', name: 'Local', rootPath: '/other', endpointId: 'local', extra: 1 }],
  }
  expect(await run(['project', 'get', '--project', 'Other'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    id: second.id,
    name: 'Other',
    path: '/other',
    active: false,
    activeSpaceId: null,
    spaces: 2,
    nodes: { total: 3, byKind: { terminal: 1, note: 2 }, rootCanvas: 1 },
    mounts: [{ mountId: 'm', name: 'Local', rootPath: '/other', endpointId: 'local' }],
  })
  expect(payloads(f, 'space.list')).toContainEqual({ projectId: second.id })
  expect(payloads(f, 'node.list')).toContainEqual({ projectId: second.id })
  expect(payloads(f, 'mount.list')).toEqual([{ projectId: second.id }])
})

it('maps worktree create --base and --branch and refuses to combine them', async () => {
  const f = fixture()
  expect(await run(['worktree', 'create', '--space', 'space-123456', '--base', 'main'], f.io)).toBe(
    0,
  )
  expect(
    await run(['worktree', 'create', '--space', 'space-123456', '--branch', 'feature/x'], f.io),
  ).toBe(0)
  expect(payloads(f, 'worktree.create')).toEqual([
    { spaceId: 'space-123456', base: 'main' },
    { spaceId: 'space-123456', branch: 'feature/x' },
  ])
  const before = f.requests.length
  for (const extra of [
    ['--base', 'main'],
    ['--name', 'x'],
  ]) {
    expect(
      await run(['worktree', 'create', '--space', 'space-123456', '--branch', 'b', ...extra], f.io),
    ).toBe(2)
  }
  expect(await run(['worktree', 'create', '--space', 'space-123456', '--base', ' '], f.io)).toBe(2)
  expect(f.requests.filter(request => request.id === 'worktree.create')).toHaveLength(2)
  expect(before).toBeGreaterThan(0)
})
