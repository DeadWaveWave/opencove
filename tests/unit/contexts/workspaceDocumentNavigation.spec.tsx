import { act } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import { useWorkspaceDocumentNavigation } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceDocumentNavigation'
import { resolveTerminalLinkTarget } from '../../../src/contexts/terminal/application/links/resolveTerminalLinkTarget'
import type { WorkspaceDocumentOpeningArgs } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceDocumentOpening'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import {
  createCanvasDocumentHarness,
  renderInCanvasDocument,
} from '../../support/canvasDocumentHarness'
import { storeBackedChannelsOf } from '../../support/workspaceCanvasStoreHarness'
import { commitCanvasDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'

function node(id: string, uri?: string): Node<TerminalNodeData> {
  return {
    id,
    position: { x: 0, y: 0 },
    data: {
      sessionId: id,
      title: id,
      width: 200,
      height: 200,
      kind: uri ? 'document' : 'terminal',
      status: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      workerBinding: { endpointId: 'remote', mountId: 'remote-mount' },
      agent: null,
      task: null,
      note: null,
      image: null,
      website: null,
      document: uri ? { uri } : null,
    },
  }
}

// The document is in the app store; `nodesRef` and `spacesRef` are its arrays, for the test to seed
// and read back, and the hook reads the store through the canvas store's reader.
function fixture(workspaceId = 'workspace') {
  const uri = 'file:///repo/main.ts'
  const terminal = node('terminal')
  const remoteDocument = node('remote-document', uri)
  const localDocument = node('local-document', uri)
  localDocument.data.workerBinding = { endpointId: 'local', mountId: 'local-mount' }
  const spaces = [
    {
      id: 'local-space',
      targetMountId: 'local-mount',
      nodeIds: ['terminal', 'local-document'],
      rect: { x: 0, y: 0, width: 600, height: 600 },
    },
    {
      id: 'remote-space',
      targetMountId: 'remote-mount',
      nodeIds: ['remote-document'],
      rect: { x: 800, y: 0, width: 600, height: 600 },
    },
  ] as WorkspaceSpaceState[]
  createCanvasDocumentHarness({
    workspaceId,
    nodes: [terminal, remoteDocument, localDocument],
    spaces,
  })
  const { nodesRef, spacesRef } = storeBackedChannelsOf(workspaceId)
  const createDocumentNode = vi.fn<WorkspaceDocumentOpeningArgs['createDocumentNode']>(() => null)
  const options: WorkspaceDocumentOpeningArgs & {
    workspaceId: string
    openSpaceExplorer: (spaceId: string) => void
    openExplorerSpaceId: string | null
  } = {
    workspaceId,
    createDocumentNode,
    reactFlow: {
      getZoom: () => 1,
      setCenter: vi.fn(),
      setViewport: vi.fn(),
    } as unknown as WorkspaceDocumentOpeningArgs['reactFlow'],
    openSpaceExplorer: vi.fn(),
    openExplorerSpaceId: null,
  }
  return {
    options: Object.assign(options, { nodesRef, spacesRef }),
    uri,
    createDocumentNode,
    terminal,
  }
}

describe('workspace document navigation', () => {
  it('accepts an unmounted local fallback in the source Space and only reuses a local document', async () => {
    const { options, uri, createDocumentNode } = fixture()
    options.nodesRef.current = options.nodesRef.current.map(entry =>
      entry.id === 'terminal'
        ? {
            ...entry,
            data: { ...entry.data, workerBinding: { endpointId: 'local', mountId: 'local-mount' } },
          }
        : entry,
    )
    const local = node('fallback-document', uri)
    local.data.workerBinding = { endpointId: 'local', mountId: null }
    options.nodesRef.current = [...options.nodesRef.current, local]
    options.spacesRef.current = options.spacesRef.current.map(space =>
      space.id === 'local-space' ? { ...space, nodeIds: [...space.nodeIds, local.id] } : space,
    )
    const { result } = renderInCanvasDocument(() => useWorkspaceDocumentNavigation(options), {
      workspaceId: options.workspaceId,
    })
    await act(async () => {
      expect(await result.current.openFileLink('terminal', { uri, mountId: null, line: 7 })).toBe(
        true,
      )
    })
    expect(result.current.navigationByNode.get(local.id)).toMatchObject({
      uri,
      mountId: null,
      line: 7,
    })
    expect(createDocumentNode).not.toHaveBeenCalled()
  })

  it('rejects an unmounted fallback from a remote source', async () => {
    const { options, uri, createDocumentNode } = fixture()
    const { result } = renderInCanvasDocument(() => useWorkspaceDocumentNavigation(options), {
      workspaceId: options.workspaceId,
    })
    expect(await result.current.openFileLink('terminal', { uri, mountId: null })).toBe(false)
    expect(createDocumentNode).not.toHaveBeenCalled()
  })
  it('creates a local document at workspace root and reuses it on the next request', async () => {
    const { options, uri, createDocumentNode, terminal } = fixture()
    terminal.data.workerBinding = { endpointId: 'local', mountId: null }
    options.nodesRef.current = [terminal]
    options.spacesRef.current = []
    createDocumentNode.mockImplementation((anchor, document, _placement, binding) => {
      const created = node('created-document', document.uri)
      created.data.workerBinding = binding
      created.position = anchor
      options.nodesRef.current = [...options.nodesRef.current, created]
      return created
    })
    const { result } = renderInCanvasDocument(() => useWorkspaceDocumentNavigation(options), {
      workspaceId: options.workspaceId,
    })
    await act(async () => {
      expect(await result.current.openFileLink('terminal', { uri, mountId: null, line: 9 })).toBe(
        true,
      )
    })
    const initialRequestId = result.current.navigationByNode.get('created-document')!.requestId
    await act(async () => {
      expect(await result.current.openFileLink('terminal', { uri, mountId: null, line: 15 })).toBe(
        true,
      )
    })
    expect(createDocumentNode).toHaveBeenCalledOnce()
    act(() => result.current.acknowledgeNavigation('created-document', initialRequestId))
    expect(result.current.navigationByNode.get('created-document')?.line).toBe(15)
  })

  it('opens a document at workspace root for a mounted source outside every Space', async () => {
    const { options, uri, createDocumentNode, terminal } = fixture()
    terminal.data.workerBinding = { endpointId: 'local', mountId: 'project-mount' }
    options.nodesRef.current = [terminal]
    options.spacesRef.current = []
    createDocumentNode.mockImplementation((anchor, document, _placement, binding) => {
      const created = node('created-document', document.uri)
      created.data.workerBinding = binding
      created.position = anchor
      options.nodesRef.current = [...options.nodesRef.current, created]
      return created
    })
    const invoke = vi.fn(async () => ({
      endpointId: 'local',
      mountId: 'project-mount',
      rootUri: 'file:///repo',
    }))
    vi.stubGlobal('opencoveApi', { controlSurface: { invoke } })
    try {
      const { result } = renderInCanvasDocument(() => useWorkspaceDocumentNavigation(options), {
        workspaceId: options.workspaceId,
      })
      await act(async () => {
        expect(
          await result.current.openFileLink('terminal', { uri, mountId: 'project-mount', line: 4 }),
        ).toBe(true)
      })
      await act(async () => {
        expect(
          await result.current.openFileLink('terminal', { uri, mountId: 'project-mount', line: 7 }),
        ).toBe(true)
      })
      expect(createDocumentNode).toHaveBeenCalledOnce()
      expect(createDocumentNode.mock.calls[0][3]).toEqual({
        endpointId: 'local',
        mountId: 'project-mount',
      })
      expect(result.current.navigationByNode.get('created-document')).toMatchObject({
        mountId: 'project-mount',
        line: 7,
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // #995: the mount answers a printed real path in its own spelling. An agent bound to the mount can
  // sit in a Space that has another binding: a local worktree of a symlinked project has none. The
  // link then opens there as it was printed, which is also how that Space's Explorer names the file.
  it.each([
    ['of the mount', 'local-mount', { uri: 'file:///repo/main.ts', mountId: 'local-mount' }],
    ['without a mount', null, { uri: 'file:///data/repo/main.ts', mountId: null }],
    ['of another mount', 'other-mount', { uri: 'file:///data/repo/main.ts', mountId: null }],
  ])(
    'opens a printed real path from a local source in its own Space %s',
    async (_name, targetMountId, expected) => {
      const { options, createDocumentNode, terminal } = fixture()
      terminal.data.workerBinding = { endpointId: 'local', mountId: 'local-mount' }
      options.nodesRef.current = [terminal]
      options.spacesRef.current = [
        { ...options.spacesRef.current[0], targetMountId, nodeIds: ['terminal'] },
        // The only other Space on the source's mount must not take the file.
        { ...options.spacesRef.current[1], targetMountId: 'local-mount', nodeIds: [] },
      ]
      createDocumentNode.mockImplementation((anchor, document, _placement, binding) => {
        const created = node('created-document', document.uri)
        created.data.workerBinding = binding
        created.position = anchor
        options.nodesRef.current = [...options.nodesRef.current, created]
        return created
      })
      const invoke = vi.fn(async () => ({
        endpointId: 'local',
        mountId: 'local-mount',
        rootUri: 'file:///repo',
      }))
      vi.stubGlobal('opencoveApi', { controlSurface: { invoke } })
      try {
        const { result } = renderInCanvasDocument(() => useWorkspaceDocumentNavigation(options), {
          workspaceId: options.workspaceId,
        })
        const resolution = await resolveTerminalLinkTarget(
          { kind: 'file', rawTarget: '/data/repo/main.ts', line: 3 },
          { cwdSource: 'unknown', endpointId: 'local', mountId: 'local-mount' },
          async () => ({ kind: 'file', uri: 'file:///repo/main.ts' }),
        )
        if (resolution.status !== 'resolved' || resolution.target.kind === 'url') {
          throw new Error('The link did not resolve.')
        }
        const { target } = resolution
        for (let click = 0; click < 2; click += 1) {
          // eslint-disable-next-line no-await-in-loop
          await act(async () => {
            expect(
              await result.current.openFileLink('terminal', {
                ...target,
                mountId: target.mountId ?? null,
              }),
            ).toBe(true)
          })
        }

        expect(createDocumentNode).toHaveBeenCalledOnce()
        expect(createDocumentNode.mock.calls[0]?.[1]).toEqual({ uri: expected.uri })
        expect(createDocumentNode.mock.calls[0]?.[3]).toEqual({
          endpointId: 'local',
          mountId: expected.mountId,
        })
        expect(result.current.navigationByNode.get('created-document')).toMatchObject({
          ...expected,
          line: 3,
        })
        expect(options.spacesRef.current.map(space => space.nodeIds)).toEqual([
          ['terminal', 'created-document'],
          [],
        ])
      } finally {
        vi.unstubAllGlobals()
      }
    },
  )

  it('reuses the document in the source mount and preserves line ranges outside node data', async () => {
    const { options, uri, createDocumentNode } = fixture()
    const { result } = renderInCanvasDocument(() => useWorkspaceDocumentNavigation(options), {
      workspaceId: options.workspaceId,
    })
    await act(async () => {
      expect(
        await result.current.openFileLink('terminal', {
          uri,
          mountId: 'remote-mount',
          line: 12,
          column: 3,
          lineEnd: 14,
          columnEnd: 8,
        }),
      ).toBe(true)
    })
    expect(createDocumentNode).not.toHaveBeenCalled()
    const intent = result.current.navigationByNode.get('remote-document')
    expect(intent).toMatchObject({
      uri,
      mountId: 'remote-mount',
      line: 12,
      column: 3,
      lineEnd: 14,
      columnEnd: 8,
    })
    expect(result.current.navigationByNode.has('local-document')).toBe(false)
    expect(options.nodesRef.current[1].data.document).toEqual({ uri })
    act(() => result.current.acknowledgeNavigation('remote-document', intent!.requestId))
    expect(result.current.navigationByNode.size).toBe(0)
  })

  it('rejects stale source mount requests and requests after the canvas has unmounted', async () => {
    const { options, uri } = fixture()
    const { result, unmount } = renderInCanvasDocument(
      () => useWorkspaceDocumentNavigation(options),
      {
        workspaceId: options.workspaceId,
      },
    )
    expect(await result.current.openFileLink('terminal', { uri, mountId: 'local-mount' })).toBe(
      false,
    )
    const open = result.current.openFileLink
    unmount()
    expect(await open('terminal', { uri, mountId: 'remote-mount' })).toBe(false)
  })

  it('rejects a delayed callback from the previous workspace even when node ids are reused', async () => {
    const { options, uri } = fixture('first')
    useAppStore.setState(state => ({
      workspaces: [...state.workspaces, { ...state.workspaces[0], id: 'second' }],
    }))
    let shown = 'first'
    const { result, rerender } = renderInCanvasDocument(
      () => useWorkspaceDocumentNavigation({ ...options, workspaceId: shown }),
      { workspaceId: () => shown },
    )
    const previousOpen = result.current.openFileLink
    act(() => {
      shown = 'second'
      useAppStore.setState({ activeWorkspaceId: 'second' })
      rerender()
    })
    await act(async () => {
      expect(await previousOpen('terminal', { uri, mountId: 'remote-mount' })).toBe(false)
    })
  })

  it('removes pending jumps when the document closes', async () => {
    const { options, uri } = fixture()
    const { result, rerender } = renderInCanvasDocument(
      () => useWorkspaceDocumentNavigation(options),
      {
        workspaceId: options.workspaceId,
      },
    )
    await act(async () => {
      await result.current.openFileLink('terminal', { uri, mountId: 'remote-mount', line: 12 })
    })
    options.nodesRef.current = options.nodesRef.current.filter(
      entry => entry.id !== 'remote-document',
    )
    rerender()
    expect(result.current.navigationByNode.size).toBe(0)
  })

  it('opens the exact directory in the source Space Explorer without creating a document', async () => {
    const { options, createDocumentNode } = fixture()
    options.openExplorerSpaceId = 'remote-space'
    const { result } = renderInCanvasDocument(() => useWorkspaceDocumentNavigation(options), {
      workspaceId: options.workspaceId,
    })
    await act(async () => {
      expect(
        await result.current.openFileLink('terminal', {
          uri: 'file:///repo/subdir',
          mountId: 'remote-mount',
          kind: 'directory',
        }),
      ).toBe(true)
    })
    expect(options.openSpaceExplorer).toHaveBeenCalledExactlyOnceWith('remote-space')
    expect(result.current.directoryTarget).toEqual({
      spaceId: 'remote-space',
      mountId: 'remote-mount',
      uri: 'file:///repo/subdir',
    })
    expect(createDocumentNode).not.toHaveBeenCalled()
  })

  it('preserves the bound document jump but discards directory navigation when its Space changes mounts', async () => {
    const { options, uri } = fixture()
    options.openExplorerSpaceId = 'remote-space'
    const { result, rerender } = renderInCanvasDocument(
      () => useWorkspaceDocumentNavigation(options),
      {
        workspaceId: options.workspaceId,
      },
    )
    await act(async () => {
      await result.current.openFileLink('terminal', { uri, mountId: 'remote-mount', line: 12 })
      await result.current.openFileLink('terminal', {
        uri: 'file:///repo/subdir',
        mountId: 'remote-mount',
        kind: 'directory',
      })
    })
    expect(result.current.navigationByNode.size).toBe(1)
    expect(result.current.directoryTarget).not.toBeNull()
    options.spacesRef.current = options.spacesRef.current.map(space =>
      space.id === 'remote-space' ? { ...space, targetMountId: 'replacement-mount' } : space,
    )
    rerender()
    expect(result.current.navigationByNode.size).toBe(1)
    expect(result.current.directoryTarget).toBeNull()
  })

  it('reveals a compact document through the collapse owner and only applies the latest link intent', async () => {
    const { options, uri } = fixture()
    const document = options.nodesRef.current[1]
    const expanded = { ...document, position: { x: 400, y: 200 } }
    options.expandNode = vi.fn(() => expanded)
    const { result } = renderInCanvasDocument(() => useWorkspaceDocumentNavigation(options), {
      workspaceId: options.workspaceId,
    })
    await act(async () => {
      const first = result.current.openFileLink('terminal', {
        uri,
        mountId: 'remote-mount',
        line: 4,
      })
      const second = result.current.openFileLink('terminal', {
        uri,
        mountId: 'remote-mount',
        line: 9,
      })
      expect(await first).toBe(false)
      expect(await second).toBe(true)
    })
    expect(options.expandNode).toHaveBeenCalledWith('remote-document')
    expect(options.reactFlow.setCenter).toHaveBeenLastCalledWith(500, 300, expect.any(Object))
    expect(result.current.navigationByNode.get('remote-document')?.line).toBe(9)
  })

  // S9 PR 4: the canvas renders for configuration only, so a document write reaches the pruning
  // through the hook's own subscription. Each row writes the document once and does not re-render
  // the host: `rerender()` would hide a hook that reads the document at render.
  describe('prunes on a document write without a render of its host', () => {
    async function openIntents() {
      const { options, uri } = fixture()
      options.openExplorerSpaceId = 'remote-space'
      const view = renderInCanvasDocument(() => useWorkspaceDocumentNavigation(options), {
        workspaceId: options.workspaceId,
      })
      await act(async () => {
        await view.result.current.openFileLink('terminal', {
          uri,
          mountId: 'remote-mount',
          line: 12,
        })
        await view.result.current.openFileLink('terminal', {
          uri: 'file:///repo/subdir',
          mountId: 'remote-mount',
          kind: 'directory',
        })
      })
      expect(view.result.current.navigationByNode.has('remote-document')).toBe(true)
      expect(view.result.current.directoryTarget).not.toBeNull()
      return { result: view.result, workspaceId: options.workspaceId }
    }

    it('drops the intent of a node that the write removes', async () => {
      const { result, workspaceId } = await openIntents()
      act(() => {
        commitCanvasDocument(workspaceId, document => ({
          ...document,
          nodes: document.nodes.filter(entry => entry.id !== 'remote-document'),
        }))
      })
      expect(result.current.navigationByNode.size).toBe(0)
    })

    it('drops the intent of a node whose document URI the write changes', async () => {
      const { result, workspaceId } = await openIntents()
      act(() => {
        commitCanvasDocument(workspaceId, document => ({
          ...document,
          nodes: document.nodes.map(entry =>
            entry.id === 'remote-document'
              ? { ...entry, data: { ...entry.data, document: { uri: 'file:///repo/other.ts' } } }
              : entry,
          ),
        }))
      })
      expect(result.current.navigationByNode.size).toBe(0)
    })

    it('drops the directory target of a Space that the write removes', async () => {
      const { result, workspaceId } = await openIntents()
      act(() => {
        commitCanvasDocument(workspaceId, document => ({
          ...document,
          spaces: document.spaces.filter(space => space.id !== 'remote-space'),
        }))
      })
      expect(result.current.directoryTarget).toBeNull()
    })

    it('drops the directory target of a Space that the write mounts elsewhere', async () => {
      const { result, workspaceId } = await openIntents()
      act(() => {
        commitCanvasDocument(workspaceId, document => ({
          ...document,
          spaces: document.spaces.map(space =>
            space.id === 'remote-space' ? { ...space, targetMountId: 'replacement-mount' } : space,
          ),
        }))
      })
      expect(result.current.directoryTarget).toBeNull()
      expect(result.current.navigationByNode.size).toBe(1)
    })
  })
})
