// @vitest-environment node

import { randomUUID } from 'node:crypto'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveSpaceMountContext } from '../../../src/contexts/space/application/resolveSpaceMountContext'
import * as http from '../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { OPERATION_REACH } from '../../../src/shared/contracts/controlSurface/operationReach'
import type { MountDto } from '../../../src/shared/contracts/dto'
import {
  startSymlinkedRootFixture,
  type SymlinkedRootFixture,
} from './mountSymlinkedRoot.testUtils'

// #995: a project folder that is a symlink has two spellings. Home knows the one the person chose;
// programs print the real one. The mount fence takes both, forwards only the mount's own spelling,
// and accepts nothing it did not accept in that spelling.

type Uri = (relativePath: string) => string
type MountCase = { kind: 'query' | 'command'; payload: (uri: Uri, name: string) => object }

const query = (payload: MountCase['payload']): MountCase => ({ kind: 'query', payload })
const command = (payload: MountCase['payload']): MountCase => ({ kind: 'command', payload })

/** Every `*InMount` operation: how it is called, or `null` when it takes no URI. */
const IN_MOUNT_CASES: Record<string, MountCase | null> = {
  'filesystem.copyEntryInMount': command((uri, name) => ({
    sourceUri: uri('README.md'),
    targetUri: uri(`${name}.md`),
  })),
  'filesystem.createDirectoryInMount': command((uri, name) => ({ uri: uri(name) })),
  'filesystem.deleteEntryInMount': command((uri, name) => ({ uri: uri(`${name}-delete.md`) })),
  'filesystem.moveEntryInMount': command((uri, name) => ({
    sourceUri: uri(`${name}-move.md`),
    targetUri: uri(`docs/${name}-moved.md`),
  })),
  'filesystem.readDirectoryInMount': query(uri => ({ uri: uri('') })),
  'filesystem.readFileBytesInMount': query(uri => ({ uri: uri('README.md') })),
  'filesystem.readFileTextInMount': query(uri => ({ uri: uri('README.md') })),
  'filesystem.renameEntryInMount': command((uri, name) => ({
    sourceUri: uri(`${name}-rename.md`),
    targetUri: uri(`${name}-renamed.md`),
  })),
  'filesystem.statInMount': query(uri => ({ uri: uri('README.md') })),
  'filesystem.writeFileTextInMount': command((uri, name) => ({
    uri: uri(`${name}-write.md`),
    content: 'text',
  })),
  'gitWorktree.createInMount': command((uri, name) => ({
    worktreesRootUri: uri('.opencove/worktrees'),
    branchMode: { kind: 'new', name: `create-${name}`, startPoint: 'HEAD' },
  })),
  'gitWorktree.getDefaultBranchInMount': null,
  'gitWorktree.graphInMount': query(uri => ({ uri: uri(''), limit: 5 })),
  'gitWorktree.listBranchesInMount': null,
  'gitWorktree.listWorktreesInMount': null,
  'gitWorktree.removeInMount': command((uri, name) => ({
    worktreeUri: uri(`worktrees/remove-${name}`),
    force: true,
    deleteBranch: false,
  })),
  'gitWorktree.renameBranchInMount': command((uri, name) => ({
    worktreeUri: uri(`worktrees/rename-${name}`),
    currentName: `rename-${name}`,
    nextName: `renamed-${name}`,
  })),
  'gitWorktree.statusSummaryInMount': query(uri => ({ uri: uri('') })),
  'integration.github.resolvePullRequestsInMount': null,
  'pty.spawnInMount': command(uri => ({ cwdUri: uri('docs'), cols: 80, rows: 24 })),
  'session.launchAgentInMount': command(uri => ({
    cwdUri: uri('docs'),
    prompt: '',
    provider: 'claude-code',
    mode: 'new',
  })),
}
const URI_CASES = Object.entries(IN_MOUNT_CASES).filter(
  (entry): entry is [string, MountCase] => entry[1] !== null,
)

let fixture: SymlinkedRootFixture

async function prepareNamedEntries(name: string) {
  for (const action of ['delete', 'move', 'rename']) {
    await writeFile(join(fixture.realRoot, `${name}-${action}.md`), action)
  }
  for (const action of ['remove', 'rename']) {
    fixture.git('worktree', 'add', '-b', `${action}-${name}`, `worktrees/${action}-${name}`)
  }
}

const call = async (mount: MountDto, id: string, { kind }: MountCase, payload: object) =>
  await fixture.home.invoke({ kind, id, payload: { mountId: mount.mountId, ...payload } })

// A symbolic link needs a privilege on Windows; the path rule has its Windows rows in
// tests/unit/shared/mountPathScope.table.ts.
describe.skipIf(process.platform === 'win32')('a mount whose root is a symlink (#995)', () => {
  beforeAll(async () => {
    fixture = await startSymlinkedRootFixture()
  }, 30_000)
  afterAll(async () => {
    await fixture?.dispose()
  }, 30_000)

  it('covers every *InMount operation, and a case without a URI has no URI field', () => {
    const inMount = Object.keys(OPERATION_REACH).filter(id => id.endsWith('InMount'))
    expect(Object.keys(IN_MOUNT_CASES).sort()).toEqual(inMount.sort())
    for (const operation of CONTROL_SURFACE_OPERATIONS) {
      if (IN_MOUNT_CASES[operation.id] === null) {
        const shape = (operation as unknown as { input: { shape: object } }).input.shape
        expect(
          Object.keys(shape).filter(key => /uri$/i.test(key)),
          operation.id,
        ).toEqual([])
      }
    }
  })

  describe.each(['remote', 'local'] as const)('on a %s endpoint', endpoint => {
    let mount: MountDto
    beforeAll(async () => {
      mount = await fixture.createMount(endpoint === 'local' ? 'local' : fixture.remoteEndpointId)
      await prepareNamedEntries(`${endpoint}-link`)
      await prepareNamedEntries(`${endpoint}-real`)
    }, 30_000)

    it.each(URI_CASES)(
      '%s takes both spellings and uses the mount’s own',
      async (id, spec) => {
        for (const [spelling, directory] of [
          ['link', fixture.root],
          ['real', fixture.realRoot],
        ] as const) {
          fixture.forwarded.length = 0
          const payload = spec.payload(fixture.uriIn(directory), `${endpoint}-${spelling}`)
          const answer = await call(mount, id, spec, payload)

          expect(answer, `${spelling}: ${JSON.stringify(answer)}`).toMatchObject({ ok: true })
          const sent = JSON.stringify(
            fixture.forwarded.filter(request => request.id !== 'filesystem.canonicalPath'),
          )
          expect(sent).not.toContain(fixture.realRoot)
          if (endpoint === 'remote') {
            expect(sent).toContain(fixture.root)
          }
        }
      },
      30_000,
    )

    it.each(URI_CASES)(
      '%s refuses a sibling of the root in both spellings',
      async (id, spec) => {
        for (const parent of [fixture.link, fixture.data]) {
          fixture.forwarded.length = 0
          const answer = await call(
            mount,
            id,
            spec,
            spec.payload(fixture.uriIn(join(parent, 'project2')), 'outside'),
          )

          expect(answer, JSON.stringify(answer)).toMatchObject({ ok: false })
          if (endpoint === 'remote') {
            expect(answer.error).toMatchObject({
              code: 'common.invalid_input',
              params: { reason: 'outside_mount' },
            })
            expect(
              fixture.forwarded.filter(request => request.id !== 'filesystem.canonicalPath'),
            ).toEqual([])
          }
        }
      },
      30_000,
    )

    it.each(URI_CASES)(
      '%s does not follow a symlink out of the root in either spelling',
      async (id, spec) => {
        for (const directory of [fixture.root, fixture.realRoot]) {
          const answer = await call(
            mount,
            id,
            spec,
            spec.payload(fixture.uriIn(join(directory, 'escape')), 'escape'),
          )

          expect(answer, `${directory}: ${JSON.stringify(answer)}`).toMatchObject({
            ok: false,
            error: { code: 'common.approved_path_required' },
          })
        }
      },
      30_000,
    )
  })

  it('answers a stat in the mount’s spelling, so one file keeps one identity', async () => {
    const mount = await fixture.createMount(fixture.remoteEndpointId)
    const stat = async () =>
      await fixture.home.invoke({
        kind: 'query',
        id: 'filesystem.statInMount',
        payload: { mountId: mount.mountId, uri: fixture.uriIn(fixture.realRoot)('README.md') },
      })
    const expected = {
      ok: true,
      value: { kind: 'file', uri: fixture.uriIn(fixture.root)('README.md') },
    }
    expect(await stat()).toMatchObject(expected)

    // Also when the Worker answers with another spelling than it was asked in.
    vi.mocked(http.invokeControlSurface).mockResolvedValueOnce({
      httpStatus: 200,
      result: {
        ok: true,
        value: { kind: 'file', uri: fixture.uriIn(fixture.realRoot)('README.md') },
      },
    } as never)
    expect(await stat()).toMatchObject(expected)
  })

  it('starts a terminal in a worktree made through the mount and removes it again', async () => {
    const projectId = randomUUID()
    const mount = await fixture.createMount(fixture.remoteEndpointId, fixture.root, projectId)
    const inMount = async (kind: 'query' | 'command', id: string, payload: object) =>
      await fixture.home.invoke({ kind, id, payload: { mountId: mount.mountId, ...payload } })

    const created = await inMount('command', 'gitWorktree.createInMount', {
      worktreesRootUri: fixture.uriIn(fixture.root)('.opencove/worktrees'),
      branchMode: { kind: 'new', name: 'space-branch', startPoint: 'HEAD' },
    })
    const path = created.value.worktree.path as string
    expect(path.startsWith(`${fixture.root}/.opencove/worktrees/`)).toBe(true)
    const listed = await inMount('query', 'gitWorktree.listWorktreesInMount', {})
    expect(listed.value.worktrees.map((entry: { path: string }) => entry.path)).toEqual(
      expect.arrayContaining([fixture.root, path]),
    )

    const context = resolveSpaceMountContext({
      space: { directoryPath: path, targetMountId: mount.mountId },
      workspacePath: fixture.root,
      mounts: await fixture.listMounts(projectId),
    })
    expect(context).toMatchObject({ withinMount: true, workingDirectory: path, repair: null })
    const cwdUri = fixture.uriIn(path)('')
    expect(await inMount('command', 'pty.spawnInMount', { cwdUri })).toMatchObject({ ok: true })
    expect(
      await inMount('command', 'gitWorktree.removeInMount', {
        worktreeUri: cwdUri,
        force: true,
        deleteBranch: true,
      }),
    ).toMatchObject({ ok: true })
  }, 30_000)

  it('keeps the real spelling of a local worktree, which local Spaces are compared with', async () => {
    const mount = await fixture.createMount('local')
    const listed = await fixture.home.invoke({
      kind: 'query',
      id: 'gitWorktree.listWorktreesInMount',
      payload: { mountId: mount.mountId },
    })
    expect(listed.value.worktrees[0].path).toBe(fixture.realRoot)
  })

  it('learns the real path of a new mount, and lists it for the canvas', async () => {
    const projectId = randomUUID()
    await fixture.createMount('local', fixture.root, projectId)
    await fixture.createMount(fixture.remoteEndpointId, fixture.root, projectId)
    await vi.waitFor(async () => {
      expect(
        (await fixture.listMounts(projectId)).map(mount => [
          mount.rootPath,
          mount.canonicalRootPath,
        ]),
      ).toEqual([
        [fixture.root, fixture.realRoot],
        [fixture.root, fixture.realRoot],
      ])
    })
  })

  it('asks for the real path after the Worker approved the new root', async () => {
    // The fixture approves a root before it makes the mount; here `mount.create` is the first to.
    const projectId = randomUUID()
    await mkdir(join(fixture.data, 'fresh'))
    let approve!: () => void
    fixture.state.approval = new Promise(resolve => {
      approve = resolve
    })
    fixture.forwarded.length = 0
    await fixture.home.invoke({
      kind: 'command',
      id: 'mount.create',
      payload: {
        projectId,
        endpointId: fixture.remoteEndpointId,
        rootPath: join(fixture.link, 'fresh'),
        name: 'Fresh',
      },
    })
    await vi.waitFor(() => expect(fixture.forwarded).toHaveLength(1))
    approve()
    await vi.waitFor(async () => {
      expect((await fixture.listMounts(projectId))[0]?.canonicalRootPath).toBe(
        join(fixture.data, 'fresh'),
      )
    })
  })

  it('tells the real path of nothing that is not approved', async () => {
    const canonicalPath = async (path: string) =>
      await fixture.remote.invoke({
        kind: 'query',
        id: 'filesystem.canonicalPath',
        payload: { path },
      })
    await fixture.createMount(fixture.remoteEndpointId)

    expect(await canonicalPath(fixture.root)).toMatchObject({
      ok: true,
      value: { path: fixture.realRoot },
    })
    for (const path of [
      fixture.link,
      join(fixture.link, 'outside'),
      join(fixture.root, 'escape'),
      join(fixture.realRoot, 'escape'),
      'project',
    ]) {
      expect(await canonicalPath(path), path).toMatchObject({
        ok: false,
        error: { code: 'common.approved_path_required' },
      })
    }
    expect(await canonicalPath(join(fixture.root, 'gone'))).toEqual({
      __opencoveControlEnvelope: true,
      ok: false,
      error: { code: 'filesystem.stat_failed', params: { reason: 'not_found' } },
    })
  })

  it('answers as before when the Worker does not know the operation', async () => {
    fixture.state.remoteLacksCanonicalPath = true
    try {
      const mount = await fixture.createMount(fixture.remoteEndpointId)
      const stat = async (directory: string) => {
        fixture.forwarded.length = 0
        return await fixture.home.invoke({
          kind: 'query',
          id: 'filesystem.statInMount',
          payload: { mountId: mount.mountId, uri: fixture.uriIn(directory)('README.md') },
        })
      }

      expect(await stat(fixture.root)).toMatchObject({ ok: true })
      expect(await stat(fixture.realRoot)).toMatchObject({
        ok: false,
        error: { code: 'common.invalid_input', params: { reason: 'outside_mount' } },
      })
      expect(fixture.forwarded.map(request => request.id)).not.toContain('filesystem.stat')
      // The answer is remembered too: an old Worker is not asked for every path.
      await stat(fixture.realRoot)
      expect(fixture.forwarded).toEqual([])

      const listed = await fixture.home.invoke({
        kind: 'query',
        id: 'gitWorktree.listWorktreesInMount',
        payload: { mountId: mount.mountId },
      })
      expect(listed.value.worktrees[0].path).toBe(fixture.realRoot)
    } finally {
      fixture.state.remoteLacksCanonicalPath = false
    }
  })

  it.each(['remote', 'local'] as const)(
    'gives a %s root that leads to the whole disk no second spelling',
    async endpoint => {
      const disk = join(fixture.data, `disk-${endpoint}`)
      await symlink('/', disk)
      const mount = await fixture.createMount(
        endpoint === 'local' ? 'local' : fixture.remoteEndpointId,
        disk,
      )

      const answer = await fixture.home.invoke({
        kind: 'query',
        id: 'filesystem.statInMount',
        payload: { mountId: mount.mountId, uri: fixture.uriIn(fixture.data)('outside/secret.md') },
      })
      expect(answer).toMatchObject({
        ok: false,
        error: { code: 'common.invalid_input', params: { reason: 'outside_mount' } },
      })
      expect((await fixture.listMounts(mount.projectId))[0]).not.toHaveProperty('canonicalRootPath')
    },
  )
})
