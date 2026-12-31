// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { MountDto } from '../../../shared/contracts/dto'
import { resolveLaunchLocation, type LaunchRequest } from './resolveLaunchLocation'
import { resolveRootCanvasDirectory } from './rootCanvasDirectory'

const PLACEHOLDER = '/data/opencove/projects/project-1'
const LOCAL = '/home/tester/code'
const REMOTE = '/srv/work'

function mount(mountId: string, rootPath: string, endpointId = 'local'): MountDto {
  return {
    mountId,
    projectId: 'project-1',
    endpointId,
    targetId: `target-${mountId}`,
    name: mountId,
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    rootPath,
    rootUri: `file://${rootPath}`,
  }
}

const here = mount('here', LOCAL)
const worker = mount('worker', REMOTE, 'worker-1')
const LOCAL_WITHOUT_MOUNT = { endpointId: 'local', mountId: null }

function locate(request: Partial<LaunchRequest>) {
  const location = resolveLaunchLocation({
    projectId: 'project-1',
    workspacePath: LOCAL,
    mounts: [here],
    space: null,
    previousRun: null,
    ...request,
  })
  return location.status === 'refused'
    ? location.reason
    : [location.mount?.mountId ?? null, location.workingDirectory]
}

describe('a new window on the root canvas', () => {
  it.each<{ project: string; request: Partial<LaunchRequest>; expected: unknown }>([
    { project: 'a local project', request: {}, expected: ['here', LOCAL] },
    {
      project: 'a local project whose default location is on a Worker',
      request: { mounts: [worker, here] },
      expected: ['worker', REMOTE],
    },
    {
      project: 'a local project whose local location was removed',
      request: { mounts: [worker] },
      expected: ['worker', REMOTE],
    },
    {
      project: 'a local project whose default location is another local folder',
      request: { mounts: [mount('docs', '/home/tester/docs'), here] },
      expected: ['docs', '/home/tester/docs'],
    },
    {
      project: 'a local project without a known location',
      request: { mounts: [] },
      expected: [null, LOCAL],
    },
    {
      project: 'a remote-only project',
      request: { workspacePath: PLACEHOLDER, mounts: [worker] },
      expected: ['worker', REMOTE],
    },
    {
      project: 'a project without a folder and without a location',
      request: { workspacePath: PLACEHOLDER, mounts: [] },
      expected: 'no_default_location',
    },
  ])('of $project starts in $expected', ({ request, expected }) => {
    expect(locate(request)).toEqual(expected)
    // What compares and records a window's directory follows the same rule.
    const { workspacePath = LOCAL, mounts = [here] } = request
    expect(resolveRootCanvasDirectory({ projectId: 'project-1', workspacePath, mounts })).toBe(
      Array.isArray(expected) ? expected[1] : null,
    )
  })
})

describe('a window on the root canvas that ran before', () => {
  const at = (
    directory: string,
    workerBinding: { endpointId: string; mountId: string | null },
  ) => ({
    directory,
    workerBinding,
  })

  it('stays where it ran when the default location is another one now', () => {
    const mounts = [worker, here]
    expect(locate({ mounts, previousRun: at(LOCAL, LOCAL_WITHOUT_MOUNT) })).toEqual([null, LOCAL])
    expect(
      locate({ mounts, previousRun: at(LOCAL, { endpointId: 'local', mountId: 'here' }) }),
    ).toEqual(['here', LOCAL])
    expect(
      locate({
        mounts: [here, worker],
        previousRun: at(`${REMOTE}/api`, { endpointId: 'worker-1', mountId: 'worker' }),
      }),
    ).toEqual(['worker', `${REMOTE}/api`])
  })

  it('stays on its computer when another location has the same path', () => {
    const twin = mount('twin', LOCAL, 'worker-1')
    expect(
      locate({
        mounts: [twin, here],
        previousRun: at(LOCAL, { endpointId: 'local', mountId: 'here' }),
      }),
    ).toEqual(['here', LOCAL])
    expect(
      locate({
        mounts: [here, twin],
        previousRun: at(LOCAL, { endpointId: 'worker-1', mountId: 'twin' }),
      }),
    ).toEqual(['twin', LOCAL])
    // The local location was removed: the project's own folder is still on this computer.
    expect(locate({ mounts: [twin], previousRun: at(LOCAL, LOCAL_WITHOUT_MOUNT) })).toEqual([
      null,
      LOCAL,
    ])
  })

  // A restore starts it in no location too, and a managed conversation is refused in another one.
  it('goes on in no location when its location on this computer was removed or made again', () => {
    const previousRun = at(LOCAL, { endpointId: 'local', mountId: 'gone' })
    expect(locate({ mounts: [here], previousRun })).toEqual([null, LOCAL])
    expect(locate({ mounts: [mount('twin', LOCAL, 'worker-1')], previousRun })).toEqual([
      null,
      LOCAL,
    ])
  })

  it('stays on its Worker when its location was made again', () => {
    const again = mount('again', '/srv', 'worker-1')
    expect(
      locate({
        mounts: [here, again],
        previousRun: at(REMOTE, { endpointId: 'worker-1', mountId: 'worker' }),
      }),
    ).toEqual(['again', REMOTE])
  })

  it('is refused, never started here, when no location on its Worker holds its folder', () => {
    const previousRun = at(REMOTE, { endpointId: 'worker-1', mountId: 'worker' })
    const elsewhere = mount('elsewhere', '/srv/elsewhere', 'worker-1')
    expect(locate({ mounts: [here], previousRun })).toBe('directory_outside_worker_mount')
    expect(locate({ mounts: [here, elsewhere], previousRun })).toBe(
      'directory_outside_worker_mount',
    )
    expect(locate({ mounts: [mount('twin', REMOTE, 'worker-2')], previousRun })).toBe(
      'directory_outside_worker_mount',
    )
  })

  it('keeps a worktree outside every location on this computer', () => {
    expect(locate({ previousRun: at('/home/tester/worktree', LOCAL_WITHOUT_MOUNT) })).toEqual([
      null,
      '/home/tester/worktree',
    ])
    expect(locate({ previousRun: { directory: '/home/tester/worktree' } })).toEqual([
      null,
      '/home/tester/worktree',
    ])
  })

  describe('in a project whose only location is on a Worker', () => {
    const remoteOnly = { workspacePath: PLACEHOLDER, mounts: [worker] }

    // Before: a window without a Space was started on this computer and recorded as local.
    it.each([
      ['on the Worker', { endpointId: 'worker-1', mountId: 'worker' }],
      ['nowhere', null],
      ['here, by an earlier reload', LOCAL_WITHOUT_MOUNT],
    ])('starts on the Worker when it is recorded %s', (_name, workerBinding) => {
      expect(
        locate({ ...remoteOnly, previousRun: { directory: `${REMOTE}/api`, workerBinding } }),
      ).toEqual(['worker', `${REMOTE}/api`])
    })

    it('starts in the default location when it records the metadata folder', () => {
      expect(locate({ ...remoteOnly, previousRun: { directory: PLACEHOLDER } })).toEqual([
        'worker',
        REMOTE,
      ])
      expect(locate({ ...remoteOnly, previousRun: { directory: ' ' } })).toEqual(['worker', REMOTE])
    })

    it('is refused outside the location', () => {
      expect(locate({ ...remoteOnly, previousRun: { directory: '/external/worktree' } })).toBe(
        'directory_outside_worker_mount',
      )
    })
  })

  it('is written as its Worker spells it, also from the real path of the root', () => {
    const linked = { ...worker, canonicalRootPath: '/data/work' }
    expect(
      locate({
        mounts: [here, linked],
        previousRun: at('/data/work/api', { endpointId: 'worker-1', mountId: 'worker' }),
      }),
    ).toEqual(['worker', `${REMOTE}/api`])
  })
})

describe('a window in a Space', () => {
  const space = (directoryPath: string, targetMountId: string | null) => ({
    directoryPath,
    targetMountId,
  })

  it('starts in the folder of the Space, in its location', () => {
    expect(locate({ mounts: [here, worker], space: space(`${REMOTE}/api`, 'worker') })).toEqual([
      'worker',
      `${REMOTE}/api`,
    ])
  })

  it('starts in its own folder when the location of the Space holds it', () => {
    expect(
      locate({
        mounts: [here, worker],
        space: space(`${REMOTE}/api`, 'worker'),
        previousRun: { directory: `${REMOTE}/web` },
      }),
    ).toEqual(['worker', `${REMOTE}/web`])
  })

  it('is refused when its own folder is outside the location of the Space', () => {
    const previousRun = { directory: '/elsewhere' }
    expect(locate({ mounts: [here, worker], space: space(REMOTE, 'worker'), previousRun })).toBe(
      'directory_outside_worker_mount',
    )
    expect(locate({ space: space(LOCAL, 'here'), previousRun })).toBe(
      'directory_outside_local_mount',
    )
  })

  it('is refused when the Space is outside its Worker location', () => {
    const outside = space('/srv/elsewhere', 'worker')
    expect(locate({ mounts: [here, worker], space: outside })).toBe('space_outside_worker_mount')
    expect(
      locate({ mounts: [here, worker], space: outside, previousRun: { directory: REMOTE } }),
    ).toBe('space_outside_worker_mount')
  })

  it('starts on this computer in a local worktree beside the project', () => {
    const worktree = space('/home/tester/worktree', null)
    expect(locate({ space: worktree })).toEqual([null, '/home/tester/worktree'])
    expect(
      locate({ space: worktree, previousRun: { directory: '/home/tester/worktree/packages/a' } }),
    ).toEqual([null, '/home/tester/worktree/packages/a'])
  })

  it('never brings a window of a Worker to this computer', () => {
    expect(
      locate({
        space: space('/home/tester/worktree', null),
        previousRun: {
          directory: '/home/tester/worktree',
          workerBinding: { endpointId: 'worker-1', mountId: 'worker' },
        },
      }),
    ).toBe('directory_outside_worker_mount')
    expect(
      locate({
        workspacePath: PLACEHOLDER,
        mounts: [worker],
        space: space('/external/worktree', null),
      }),
    ).toBe('space_outside_worker_mount')
  })

  // Two computers can have the same path, so the folder alone does not say where the window ran.
  describe('whose location is on another computer, at the same path', () => {
    const twin = mount('twin', LOCAL, 'worker-1')
    const ranOn = (endpointId: string, mountId: string | null) => ({
      directory: `${LOCAL}/api`,
      workerBinding: { endpointId, mountId },
    })

    it('is refused and not moved there', () => {
      const mounts = [here, twin]
      expect(
        locate({ mounts, space: space(LOCAL, 'here'), previousRun: ranOn('worker-1', 'twin') }),
      ).toBe('directory_outside_local_mount')
      expect(
        locate({ mounts, space: space(LOCAL, 'twin'), previousRun: ranOn('local', 'here') }),
      ).toBe('directory_outside_worker_mount')
      expect(
        locate({
          mounts: [...mounts, mount('other', LOCAL, 'worker-2')],
          space: space(LOCAL, 'twin'),
          previousRun: ranOn('worker-2', 'other'),
        }),
      ).toBe('directory_outside_worker_mount')
      // Its Worker was removed from the project: that does not make this computer its own.
      expect(
        locate({
          mounts: [here],
          space: space(LOCAL, 'here'),
          previousRun: ranOn('worker-1', 'twin'),
        }),
      ).toBe('directory_outside_local_mount')
    })

    it('starts in the Space when it ran there, or does not record where', () => {
      const mounts = [here, twin]
      const inWorkerSpace = { mounts, space: space(LOCAL, 'twin') }
      expect(locate({ ...inWorkerSpace, previousRun: ranOn('worker-1', 'twin') })).toEqual([
        'twin',
        `${LOCAL}/api`,
      ])
      expect(locate({ ...inWorkerSpace, previousRun: { directory: `${LOCAL}/api` } })).toEqual([
        'twin',
        `${LOCAL}/api`,
      ])
    })

    it('starts on the Worker of the Space when its own was connected again as a new one', () => {
      expect(
        locate({
          mounts: [here, twin],
          space: space(LOCAL, 'twin'),
          previousRun: ranOn('worker-before', 'gone'),
        }),
      ).toEqual(['twin', `${LOCAL}/api`])
    })
  })

  it('without a folder of its own starts where the root canvas does', () => {
    expect(locate({ mounts: [worker, here], space: space('', null) })).toEqual(['worker', REMOTE])
    expect(
      locate({ workspacePath: PLACEHOLDER, mounts: [worker], space: space(PLACEHOLDER, null) }),
    ).toEqual(['worker', REMOTE])
    expect(locate({ mounts: [], space: space('', null) })).toEqual([null, LOCAL])
  })

  it('says how the stored Space differs, from its own folder and never from the window', () => {
    const location = resolveLaunchLocation({
      projectId: 'project-1',
      workspacePath: LOCAL,
      mounts: [here],
      space: space(`${LOCAL}/packages`, 'gone'),
      previousRun: { directory: `${LOCAL}/packages/a` },
    })
    expect(location).toMatchObject({
      status: 'located',
      workingDirectory: `${LOCAL}/packages/a`,
      repair: { targetMountId: 'here', directoryPath: `${LOCAL}/packages` },
    })
  })
})
