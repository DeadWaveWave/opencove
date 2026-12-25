import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SidebarProjectRow } from './SidebarProjectRow'

vi.mock('@dnd-kit/sortable', () => ({
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: () => undefined,
    transform: null,
    transition: undefined,
    isDragging: false,
  }),
}))

const workspace = {
  id: 'workspace-rail',
  name: 'infra-terraform-modules',
  iconId: 'database' as const,
}

function renderRow(overrides: Partial<React.ComponentProps<typeof SidebarProjectRow>> = {}) {
  const props = {
    workspace,
    remote: null,
    waitingAgentCount: 0,
    workingAgentCount: 0,
    isUnfolded: false,
    onToggleUnfolded: vi.fn(),
    onSelectWorkspace: vi.fn(),
    onOpenProjectContextMenu: vi.fn(),
    ...overrides,
  }
  return { props, ...render(<SidebarProjectRow {...props} />) }
}

const row = () => screen.getByTestId('workspace-item-workspace-rail')

describe('SidebarProjectRow', () => {
  it('is one line with the name, which switches to the project', () => {
    const { props } = renderRow()
    expect(row().textContent).toBe('infra-terraform-modules')
    // The row cuts a long name, so its tooltip always has all of it.
    fireEvent.focus(row())
    expect(screen.getByRole('tooltip').textContent).toBe('infra-terraform-modules')
    fireEvent.click(row())
    expect(props.onSelectWorkspace).toHaveBeenCalledWith('workspace-rail')
  })

  it('counts the agents that wait, once there is more than one, and names them', () => {
    const { unmount } = renderRow({ waitingAgentCount: 1 })
    expect(screen.getByTestId('workspace-project-attention-workspace-rail').textContent).toBe('')
    expect(row().getAttribute('aria-label')).toBe('infra-terraform-modules\n1 agent needs you')
    unmount()
    renderRow({ waitingAgentCount: 120, workingAgentCount: 2 })
    expect(screen.getByTestId('workspace-project-attention-workspace-rail').textContent).toBe('99+')
    expect(screen.queryByTestId('workspace-project-working-workspace-rail')).toBeNull()
    expect(row().getAttribute('aria-label')).toBe(
      'infra-terraform-modules\n120 agents need you\n2 agents working',
    )
  })

  it('marks a project whose agents only work', () => {
    renderRow({ workingAgentCount: 2 })
    expect(screen.getByTestId('workspace-project-working-workspace-rail')).not.toBeNull()
  })

  it('unfolds its tree in place without switching', () => {
    const { props } = renderRow({ children: <p>tree</p>, isUnfolded: true })
    expect(screen.getByText('tree')).toBeTruthy()
    const chevron = screen.getByTestId('workspace-project-unfold-workspace-rail')
    expect(chevron.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(chevron)
    expect(props.onToggleUnfolded).toHaveBeenCalledTimes(1)
    expect(props.onSelectWorkspace).not.toHaveBeenCalled()
  })
})
