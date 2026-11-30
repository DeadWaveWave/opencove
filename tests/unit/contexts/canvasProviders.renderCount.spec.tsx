import { act, render } from '@testing-library/react'
import { ReactFlowProvider, type Node } from '@xyflow/react'
import React, { useContext, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { WorkspaceCanvasProviders } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/WorkspaceCanvasProviders'
import { WorkspaceDocumentNavigationContext } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/WorkspaceDocumentNavigationContext'
import { useFilesystemNodesActions } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/FilesystemNodesContext'
import {
  useCanvasNodeCommands,
  useWorkspaceCanvasNodeTypeParameters,
  type WorkspaceCanvasNodeTypesParams,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeTypes.context'
import * as filesystemNodes from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useFilesystemNodes'
import type { CanvasCollapseCommands } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/useCanvasCollapse'
import type { CanvasNodeCommands } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeCommands'
import { commitCanvasDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import { createCanvasDocumentHarness } from '../../support/canvasDocumentHarness'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'

// Counts the renders of the providers: one call of `useFilesystemNodes` per render of them.
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useFilesystemNodes',
  async importOriginal => {
    const original =
      await importOriginal<
        typeof import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useFilesystemNodes')
      >()
    return { ...original, useFilesystemNodes: vi.fn(original.useFilesystemNodes) }
  },
)

const renders = { plain: 0, filesystem: 0, navigation: 0, nodeTypes: 0, commands: 0 }

function Plain(): null {
  renders.plain += 1
  return null
}
function FilesystemConsumer(): null {
  useFilesystemNodesActions()
  renders.filesystem += 1
  return null
}
function NavigationConsumer(): null {
  useContext(WorkspaceDocumentNavigationContext)
  renders.navigation += 1
  return null
}
function NodeTypesConsumer(): null {
  useWorkspaceCanvasNodeTypeParameters()
  renders.nodeTypes += 1
  return null
}
function CommandsConsumer(): null {
  useCanvasNodeCommands()
  renders.commands += 1
  return null
}

function terminal(id: string): Node<TerminalNodeData> {
  return {
    id,
    position: { x: 0, y: 0 },
    data: { kind: 'terminal', width: 100, height: 100, sessionId: id } as TerminalNodeData,
  }
}

// S9 PR 4 / document navigation: the providers subscribe to the document for the navigation
// pruning, so a document write renders them. What they render must be the stable `children` that
// `WorkspaceCanvasInner` created, and every context value must keep its identity: otherwise each
// canvas leaf would render for every document write, which is what PR 4 removed.
describe('WorkspaceCanvasProviders render counts on a document write', () => {
  it('renders the providers and none of their children or context consumers', () => {
    const harness = createCanvasDocumentHarness({ nodes: [terminal('a')] })
    const nodeTypesParameters = {
      commands: {} as CanvasNodeCommands,
    } as WorkspaceCanvasNodeTypesParams
    const collapse = { expandNode: vi.fn() } as unknown as CanvasCollapseCommands
    const nodeStore = { createDocumentNode: vi.fn(), createFolderNode: vi.fn() }
    const openSpaceExplorer = vi.fn()
    const children: ReactElement = (
      <>
        <Plain />
        <FilesystemConsumer />
        <NavigationConsumer />
        <NodeTypesConsumer />
        <CommandsConsumer />
      </>
    )
    render(
      <CanvasStoreTestProvider workspaceId={harness.workspaceId}>
        <ReactFlowProvider>
          <WorkspaceCanvasProviders
            nodeTypesParameters={nodeTypesParameters}
            collapse={collapse}
            workspaceId={harness.workspaceId}
            nodeStore={nodeStore}
            openSpaceExplorer={openSpaceExplorer}
            openExplorerSpaceId={null}
          >
            {children}
          </WorkspaceCanvasProviders>
        </ReactFlowProvider>
      </CanvasStoreTestProvider>,
    )
    const providerRenders = () => vi.mocked(filesystemNodes.useFilesystemNodes).mock.calls.length
    const before = { ...renders }
    const providersBefore = providerRenders()

    act(() => {
      commitCanvasDocument(harness.workspaceId, document => ({
        ...document,
        nodes: [...document.nodes, terminal('b')],
      }))
    })
    act(() => {
      commitCanvasDocument(harness.workspaceId, document => ({
        ...document,
        nodes: document.nodes.map(node =>
          node.id === 'a' ? { ...node, position: { x: 40, y: 40 } } : node,
        ),
      }))
    })

    // The writes reach the providers (their navigation hook subscribes), so the zero below is a
    // measurement of stable children and not of a write that never arrived.
    expect(providerRenders() - providersBefore).toBeGreaterThanOrEqual(2)
    expect(renders).toEqual(before)
  })
})
