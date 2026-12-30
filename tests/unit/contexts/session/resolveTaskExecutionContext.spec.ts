import { describe, expect, it } from 'vitest'
import { resolveRootCanvasDirectory } from '../../../../src/contexts/space/application/rootCanvasDirectory'
import { resolveTaskExecutionContext } from '../../../../src/contexts/session/application/resolveTaskExecutionContext'

const rootDirectory = resolveRootCanvasDirectory({
  projectId: 'workspace-1',
  workspacePath: '/tmp/repo',
  mounts: null,
})

describe('resolveTaskExecutionContext', () => {
  it('resolves to the owning space directory when present', () => {
    const result = resolveTaskExecutionContext({
      spaces: [
        { id: 'space-1', directoryPath: '/tmp/repo/.opencove/worktrees/demo', nodeIds: ['t'] },
      ],
      taskNodeId: 't',
      rootDirectory,
    })

    expect(result?.workingDirectory).toBe('/tmp/repo/.opencove/worktrees/demo')
    expect(result?.target).toEqual({
      scheme: 'file',
      rootPath: '/tmp/repo/.opencove/worktrees/demo',
      rootUri: 'file:///tmp/repo/.opencove/worktrees/demo',
    })
    expect(result?.endpoint).toEqual({ endpointId: 'local', kind: 'local' })
  })

  it('falls back to the root canvas directory when the space directory is empty', () => {
    const result = resolveTaskExecutionContext({
      spaces: [{ id: 'space-1', directoryPath: '   ', nodeIds: ['t'] }],
      taskNodeId: 't',
      rootDirectory,
    })

    expect(result?.workingDirectory).toBe('/tmp/repo')
    expect(result?.target.rootUri).toBe('file:///tmp/repo')
  })

  it('is unknown while the directory of the root canvas is', () => {
    const input = { taskNodeId: 't', rootDirectory: null }
    expect(resolveTaskExecutionContext({ ...input, spaces: [] })).toBeNull()
    expect(
      resolveTaskExecutionContext({
        ...input,
        spaces: [{ id: 'space-1', directoryPath: '/srv/work', nodeIds: ['t'] }],
      })?.workingDirectory,
    ).toBe('/srv/work')
  })
})
