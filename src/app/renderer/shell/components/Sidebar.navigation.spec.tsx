import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceState } from '@contexts/workspace/presentation/renderer/types'
import { useViewportSpaceStore } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/viewportSpace'
import { useAgentAttentionStore } from '../store/useAgentAttentionStore'
import { Sidebar } from './Sidebar'

vi.mock('../hooks/useWorkspaceMountSummaries', () => ({
  useWorkspaceMountDetails: () => ({
    remote: {
      summary: 'remote',
      remote: { endpointId: 'dev', displayName: 'Development', rootPath: '/srv/code' },
    },
  }),
}))

function project(id: string): WorkspaceState {
  return {
    id,
    name: id,
    path: '/tmp/private-project',
    worktreesRoot: '',
    nodes: [],
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    viewport: { x: 10, y: 20, zoom: 0.5 },
    isMinimapVisible: false,
  }
}

type AgentNode = WorkspaceState['nodes'][number]

function agentNode(
  id: string,
  status: 'waiting' | 'running' | 'standby',
  labelColorOverride: 'orange' | null = null,
): AgentNode {
  return {
    id,
    position: { x: 0, y: 0 },
    data: {
      sessionId: '',
      title: id,
      kind: 'agent',
      width: 400,
      height: 300,
      status,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      labelColorOverride,
      task: null,
      note: null,
      image: null,
      document: null,
      website: null,
      agent: {
        provider: 'codex',
        prompt: '',
        model: null,
        effectiveModel: null,
        launchMode: 'new',
        resumeSessionId: null,
        executionDirectory: '',
        expectedDirectory: null,
        directoryMode: 'workspace',
        customDirectory: null,
        shouldCreateDirectory: false,
        taskId: null,
      },
    },
  }
}

function renderSidebar(overrides: Partial<React.ComponentProps<typeof Sidebar>> = {}) {
  const props = {
    workspaces: [project('local'), project('remote')],
    activeWorkspaceId: 'local',
    persistNotice: null,
    onSelectWorkspace: vi.fn(),
    onSelectSpace: vi.fn(),
    onSelectAgentNode: vi.fn(),
    onOpenProjectContextMenu: vi.fn(),
    onReorderWorkspaces: vi.fn(),
    ...overrides,
  }
  return { props, ...render(<Sidebar {...props} />) }
}

describe('Sidebar navigation semantics', () => {
  afterEach(() => {
    useAgentAttentionStore.setState(useAgentAttentionStore.getInitialState(), true)
    useViewportSpaceStore.setState(useViewportSpaceStore.getInitialState(), true)
  })

  it('lights the Space in the middle of the view, not the one picked last', () => {
    const space = (id: string, parentSpaceId: string | null = null) => ({
      id,
      name: id,
      directoryPath: '',
      targetMountId: null,
      labelColor: null,
      nodeIds: [],
      rect: null,
      parentSpaceId,
    })
    const workspace = {
      ...project('local'),
      spaces: [space('picked'), space('in-view'), space('nested', 'in-view')],
      activeSpaceId: 'picked',
    }
    renderSidebar({ workspaces: [workspace, project('remote')] })
    const current = () =>
      ['picked', 'in-view'].filter(
        id =>
          screen.getByTestId(`workspace-space-item-local-${id}`).getAttribute('aria-current') ===
          'location',
      )
    const lookAt = (spaceId: string | null) =>
      act(() => useViewportSpaceStore.getState().report('local', spaceId))
    expect(current()).toEqual([])
    lookAt('in-view')
    expect(current()).toEqual(['in-view'])
    lookAt('picked')
    expect(current()).toEqual(['picked'])
    // A nested Space has no row; the one around it is where you are.
    lookAt('nested')
    expect(current()).toEqual(['in-view'])
    lookAt(null)
    expect(current()).toEqual([])
  })

  it('unfolds another project in place without switching to it', () => {
    const { props } = renderSidebar()
    expect(screen.queryByTestId('workspace-project-navigation-remote')).toBeNull()
    fireEvent.click(screen.getByTestId('workspace-project-unfold-remote'))
    expect(screen.getByTestId('workspace-project-navigation-remote')).toBeTruthy()
    expect(screen.getByTestId('workspace-project-navigation-local')).toBeTruthy()
    expect(screen.getByTestId('workspace-item-local').getAttribute('aria-current')).toBe('page')
    expect(props.onSelectWorkspace).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('workspace-project-unfold-remote'))
    expect(screen.queryByTestId('workspace-project-navigation-remote')).toBeNull()
  })

  it('puts the current project first, whatever its place in the order', () => {
    const { container } = renderSidebar({ activeWorkspaceId: 'remote' })
    const projects = [...container.querySelectorAll('[data-cove-part="sidebar-project"]')]
    expect(projects.map(element => element.getAttribute('data-testid'))).toEqual([
      'workspace-item-remote',
      'workspace-item-local',
    ])
  })

  it('leaves out the project canvas while nobody works on it, and never shows a path', () => {
    renderSidebar()
    expect(screen.queryByTestId('workspace-space-root-local')).toBeNull()
    expect(screen.getByTestId('workspace-sidebar-navigation').textContent).not.toContain('/tmp/')
  })

  it('shows remote identity independently of the active project and opens location details', () => {
    const { props, rerender } = renderSidebar()
    expect(screen.queryByTestId('workspace-sidebar-remote')).toBeNull()
    expect(screen.getByTestId('workspace-project-remote-remote')).toBeTruthy()
    rerender(<Sidebar {...props} activeWorkspaceId="remote" />)
    fireEvent.click(screen.getByTestId('workspace-sidebar-remote'))
    expect(within(screen.getByRole('note')).getByText('/srv/code')).toBeTruthy()
    expect(props.onSelectWorkspace).not.toHaveBeenCalled()
  })

  it('counts only agents waiting for user input, independently of group and own color', () => {
    const workspace = project('local')
    workspace.nodes = (['waiting', 'running'] as const).map((status, index) =>
      agentNode(`agent-${index}`, status, index === 0 ? 'orange' : null),
    )
    workspace.spaces = [
      {
        id: 'space',
        name: 'ui/chrome',
        directoryPath: '',
        targetMountId: null,
        labelColor: 'green',
        nodeIds: ['agent-0', 'agent-1'],
        rect: null,
      },
    ]
    const { props, rerender } = renderSidebar({
      workspaces: [workspace, project('remote')],
      currentNodeId: 'agent-0',
    })
    expect(
      screen
        .getByTestId('workspace-agent-item-local-agent-0')
        .getAttribute('data-cove-label-color'),
    ).toBe('orange')
    expect(
      screen.getByTestId('workspace-agent-item-local-agent-0').getAttribute('aria-current'),
    ).toBe('location')
    expect(
      screen
        .getByTestId('workspace-agent-item-local-agent-0')
        .classList.contains('workspace-agent-item--current'),
    ).toBe(false)
    expect(
      screen
        .getByTestId('workspace-agent-item-local-agent-1')
        .hasAttribute('data-cove-label-color'),
    ).toBe(false)
    expect(
      screen.getByTestId('workspace-space-item-local-space').hasAttribute('aria-current'),
    ).toBe(false)
    expect(
      screen
        .getByTestId('workspace-space-item-local-space')
        .classList.contains('workspace-space-item--active'),
    ).toBe(false)

    rerender(<Sidebar {...props} activeWorkspaceId="remote" />)
    const row = screen.getByTestId('workspace-item-local')
    expect(row.getAttribute('aria-label')).toContain('1 agent needs you')
  })

  it('shows an Agent whose card you have not answered as waiting, on its row and its project', () => {
    const workspace = project('local')
    workspace.nodes = [agentNode('agent-0', 'standby'), agentNode('agent-1', 'standby')]
    useAgentAttentionStore.setState({
      notifications: [
        {
          kind: 'agent-standby',
          id: 'session-0',
          sessionId: 'session-0',
          workspaceId: 'local',
          workspaceName: 'local',
          workspacePath: '/tmp/local',
          nodeId: 'agent-0',
          title: 'agent-0',
          taskId: null,
          taskTitle: null,
          spaceId: null,
          spaceName: null,
          spaceDirectoryPath: null,
          executionDirectory: '/tmp/local',
          gitContext: null,
          pullRequest: null,
          createdAt: 1,
        },
      ],
    })
    const { props, rerender } = renderSidebar({ workspaces: [workspace, project('remote')] })
    rerender(<Sidebar {...props} activeWorkspaceId="remote" />)
    expect(screen.getByTestId('workspace-project-attention-local')).toBeTruthy()
    rerender(<Sidebar {...props} activeWorkspaceId="local" />)

    const row = () => screen.getByTestId('workspace-agent-item-local-agent-0')
    expect(row().querySelector('.workspace-agent-item__status--waiting')?.textContent).toBe(
      'Finished',
    )
    expect(screen.getByTestId('workspace-agent-item-local-agent-1').textContent).toContain(
      'Standby',
    )

    act(() => useAgentAttentionStore.getState().acknowledgeNode('local', 'agent-0'))
    expect(row().querySelector('.workspace-agent-item__status--standby')?.textContent).toBe(
      'Standby',
    )
  })
})
