// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { ResolvedNodeCreationTarget } from '../../../src/contexts/workspace/application/nodeControl/nodeCreationTarget'
import { resolveFilesystemCreateData } from '../../../src/contexts/workspace/application/nodeControl/nodeCreateFilesystem'
import { normalizeCreateNodeData } from '../../../src/contexts/workspace/application/nodeControl/nodeDataFactory'
import { createAppError } from '../../../src/shared/errors/appError'

// A Windows Worker: the host's `node:path` is win32 and its working directory is on drive C.
vi.mock('node:path', async () => {
  const { win32 } = await vi.importActual<typeof import('node:path')>('node:path')
  const host = { ...win32, resolve: (...parts: string[]) => win32.resolve('C:\\work', ...parts) }
  return { ...host, default: host }
})

describe('an absolute document or folder path keeps its own flavour on any Worker', () => {
  it.each([
    ['/home/u/repo/README.md', '/home/u/repo/README.md', 'file:///home/u/repo/README.md'],
    ['/home/u/repo/docs/../README.md', '/home/u/repo/README.md', 'file:///home/u/repo/README.md'],
    // A trailing space is part of the name: this is another file than README.md.
    ['/home/u/repo/README.md ', '/home/u/repo/README.md ', 'file:///home/u/repo/README.md%20'],
    [
      'C:\\Users\\u\\repo\\README.md',
      'C:\\Users\\u\\repo\\README.md',
      'file:///C:/Users/u/repo/README.md',
    ],
    [
      'C:\\Users\\u\\docs\\..\\README.md',
      'C:\\Users\\u\\README.md',
      'file:///C:/Users/u/README.md',
    ],
  ])('%s → %s', (given, path, uri) => {
    expect(normalizeCreateNodeData('document', { path: given })).toEqual({
      kind: 'document',
      path,
      uri,
    })
  })
})

describe('a missing path on a mount-bound Space', () => {
  it('suggests listing its folder in that mount', async () => {
    const target = {
      workspace: { id: 'project' },
      space: { id: 'space', targetMountId: 'mount-1' },
      mount: { endpointId: 'remote', mountId: 'mount-1' },
      workingDirectory: '/home/u/repo',
    } as unknown as ResolvedNodeCreationTarget
    await expect(
      resolveFilesystemCreateData({
        target,
        data: {
          kind: 'document',
          path: '/home/u/repo/missing.md',
          uri: 'file:///home/u/repo/missing.md',
        },
        stat: async () => {
          throw createAppError('filesystem.stat_failed', { params: { reason: 'not_found' } })
        },
      }),
    ).rejects.toMatchObject({
      details: {
        reason: 'path_not_found',
        next: ['opencove fs ls --uri file:///home/u/repo --mount mount-1'],
      },
    })
  })
})
