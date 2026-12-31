// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { MountDto } from '../../../shared/contracts/dto'
import {
  loadRootCanvasDirectory,
  resolveRootCanvasDirectory,
  resolveSpaceDirectory,
  resolveUnrecordedWindowDirectory,
} from './rootCanvasDirectory'
import { resolveSpaceMountContext } from './resolveSpaceMountContext'

const PLACEHOLDER = '/data/opencove/projects/project-1'
const LOCAL = '/home/tester/code'
const REMOTE = '/srv/work'

function mount(rootPath: string, endpointId = 'local'): MountDto {
  return {
    mountId: `mount-${rootPath}`,
    projectId: 'project-1',
    endpointId,
    targetId: `target-${rootPath}`,
    name: rootPath,
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    rootPath,
    rootUri: `file://${rootPath}`,
  }
}

describe('resolveRootCanvasDirectory', () => {
  it.each([
    { project: 'a local project', path: LOCAL, mounts: [mount(LOCAL)], expected: LOCAL },
    { project: 'a local project not listed yet', path: LOCAL, mounts: null, expected: LOCAL },
    { project: 'a local project without mounts', path: LOCAL, mounts: [], expected: LOCAL },
    {
      project: 'a local project whose default location is another one',
      path: LOCAL,
      mounts: [mount(REMOTE, 'remote-1'), mount(LOCAL)],
      expected: REMOTE,
    },
    {
      project: 'a remote-only project',
      path: PLACEHOLDER,
      mounts: [mount(REMOTE, 'remote-1'), mount('/srv/other', 'remote-1')],
      expected: REMOTE,
    },
    { project: 'a remote-only project not listed yet', path: PLACEHOLDER, mounts: null },
    { project: 'a remote-only project without mounts', path: PLACEHOLDER, mounts: [] },
    { project: 'a project without a path', path: ' ', mounts: null },
  ])('is $expected for $project', ({ path, mounts, expected = null }) => {
    expect(
      resolveRootCanvasDirectory({ projectId: 'project-1', workspacePath: path, mounts }),
    ).toBe(expected)
  })

  it('asks for the locations of a project with a local folder too', async () => {
    const listMounts = async () => [mount(REMOTE, 'remote-1'), mount(LOCAL)]
    expect(
      await loadRootCanvasDirectory({ projectId: 'project-1', workspacePath: LOCAL, listMounts }),
    ).toBe(REMOTE)
  })

  it.each([
    { path: LOCAL, expected: LOCAL },
    { path: PLACEHOLDER, expected: REMOTE },
    { path: ' ', expected: null },
  ])('says that a window without a recorded directory runs in $expected', ({ path, expected }) => {
    const project = { projectId: 'project-1', workspacePath: path }
    const root = resolveRootCanvasDirectory({ ...project, mounts: [mount(REMOTE, 'remote-1')] })
    expect(resolveUnrecordedWindowDirectory(project, root)).toBe(expected)
  })

  it('is where a launch on the root canvas of a remote-only project starts', () => {
    const mounts = [mount(REMOTE, 'remote-1'), mount('/srv/other', 'remote-1')]
    expect(
      resolveRootCanvasDirectory({ projectId: 'project-1', workspacePath: PLACEHOLDER, mounts }),
    ).toBe(
      resolveSpaceMountContext({
        space: null,
        workspacePath: PLACEHOLDER,
        mounts,
        fallbackToFirstMount: true,
      }).workingDirectory,
    )
  })

  it('is no plain path for the compiler', () => {
    // @ts-expect-error the project's path is not the directory of the root canvas (#981)
    expect(resolveSpaceDirectory(null, PLACEHOLDER)).toBe(PLACEHOLDER)
  })
})

describe('resolveSpaceDirectory', () => {
  const root = resolveRootCanvasDirectory({
    projectId: 'project-1',
    workspacePath: LOCAL,
    mounts: null,
  })

  it('is the directory of the Space, and that of the root canvas without one', () => {
    expect(resolveSpaceDirectory({ directoryPath: REMOTE }, root)).toBe(REMOTE)
    expect(resolveSpaceDirectory({ directoryPath: ' ' }, root)).toBe(LOCAL)
    expect(resolveSpaceDirectory(null, root)).toBe(LOCAL)
    expect(resolveSpaceDirectory(null, null)).toBeNull()
  })
})
