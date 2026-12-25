import React from 'react'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EyeOffIcon,
  MoreIcon,
  PinIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useTranslation } from '@app/renderer/i18n'
import type { ProjectContextMenuState } from '../types'
import { type SidebarProjectTreeModel, type SidebarSpaceGroupModel } from '../utils/sidebarTree'
import { AgentStatusMark } from './AgentStatusMark'
import { SidebarAgentItems } from './SidebarAgentItems'
import { createSpaceSortableId, sidebarSortableTransition } from './SidebarDnd'
import { ProjectIcon } from './ProjectIcon'
import { useAppStore } from '../store/useAppStore'
import { useRootSpaceIdInView } from '../hooks/useRootSpaceInView'
import { useProjectWorktrees } from '@contexts/workspace/presentation/renderer/worktreeInfo/useProjectWorktrees'
import {
  resolveSpaceBranch,
  type SpaceBranch,
} from '@contexts/workspace/presentation/renderer/worktreeInfo/spaceBranch'

export function getTreeChildGroups(tree: SidebarProjectTreeModel): SidebarSpaceGroupModel[] {
  return [tree.projectRootGroup, ...tree.spaceGroups]
}

type NavigationProps = {
  onSelectSpace: (workspaceId: string, spaceId: string) => void
  onOpenProjectContextMenu: (state: ProjectContextMenuState) => void
  onSelectAgentNode: (workspaceId: string, nodeId: string) => void
  onRestoreSidebarItem?: (kind: 'space' | 'agent', id: string, name: string) => void
}

/** A folded Space says for its Agents whether one needs you, or else whether one works. */
function FoldedAgentsMark({
  agents,
}: {
  agents: SidebarSpaceGroupModel['agents']
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const waiting = agents.filter(agent => agent.status === 'waiting').length
  const working = agents.filter(agent => agent.status === 'working').length
  if (waiting + working === 0) {
    return null
  }
  return (
    <span className="workspace-space-item__folded">
      <AgentStatusMark state={waiting > 0 ? 'waiting' : 'working'} />
      <span className="cove-visually-hidden">
        {waiting > 0
          ? t('sidebar.agentsNeedInput', { count: waiting })
          : t('sidebar.agentsWorking', { count: working })}
      </span>
    </span>
  )
}

function SpaceGroup({
  workspaceId,
  group,
  isActive,
  currentNodeId,
  isExpanded,
  branch,
  onSelectSpace,
  onToggleSpaceGroup,
  onSelectAgentNode,
  onOpenProjectContextMenu,
  onRestoreSidebarItem,
}: NavigationProps & {
  workspaceId: string
  group: SidebarSpaceGroupModel
  isActive: boolean
  currentNodeId: string | null
  isExpanded: boolean
  onToggleSpaceGroup: (groupKey: string) => void
  /** The branch of the worktree the Space works in, if it has one of its own. */
  branch: SpaceBranch | null
}): React.JSX.Element {
  const { t } = useTranslation()
  const { space } = group
  // The project canvas is no Space: it cannot be moved, pinned or hidden, only folded.
  const label = space ? group.name : t('sidebar.rootCanvas')
  const branchText = branch
    ? branch.kind === 'detached'
      ? `${t('worktree.detached')} ${branch.value}`
      : branch.value
    : null
  const hasAgents = group.agents.length > 0
  const toggle = (): void => onToggleSpaceGroup(`${workspaceId}:${group.id}`)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: space ? createSpaceSortableId(workspaceId, group.id) : `${workspaceId}:${group.id}`,
    disabled: !space,
    transition: sidebarSortableTransition,
    data: space ? { kind: 'space', workspaceId, spaceId: group.id } : undefined,
  })
  const openMenu = (x: number, y: number): void => {
    if (space) {
      onOpenProjectContextMenu({
        workspaceId,
        x,
        y,
        target: { kind: 'space', workspaceId, spaceId: space.id },
      })
    }
  }

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
      }}
      className={`workspace-space-group workspace-space-group--${space ? 'space' : 'root'}`}
      data-sidebar-hidden={group.sidebarHidden || undefined}
      data-cove-label-color={group.labelColor ?? undefined}
    >
      <div data-cove-part="sidebar-space" className="workspace-sidebar__row workspace-space-item">
        <button
          type="button"
          className="workspace-sidebar__select workspace-space-item__select"
          data-testid={
            space
              ? `workspace-space-item-${workspaceId}-${group.id}`
              : `workspace-space-root-${workspaceId}`
          }
          aria-current={isActive ? 'location' : undefined}
          title={branch ? `${label}\n${branch.title}` : label}
          {...(space ? attributes : {})}
          {...(space ? listeners : {})}
          onContextMenu={event => {
            event.preventDefault()
            openMenu(event.clientX, event.clientY)
          }}
          onClick={() => (space ? onSelectSpace(workspaceId, space.id) : toggle())}
        >
          <span className="workspace-space-item__mark" aria-hidden="true" />
          <span className="workspace-space-item__name">{label}</span>
          <span className="workspace-sidebar__rest">
            {branchText ? (
              <span className="workspace-space-item__meta-branch">{branchText}</span>
            ) : null}
            {isExpanded ? null : <FoldedAgentsMark agents={group.agents} />}
          </span>
        </button>
        <span className="workspace-sidebar__actions">
          {space?.pinned && !group.sidebarHidden ? (
            <IconButton
              size="xs"
              className="workspace-sidebar__action workspace-space-item__pin"
              data-testid={`workspace-space-unpin-${workspaceId}-${group.id}`}
              label={t('projectContextMenu.unpinSpace')}
              onClick={() =>
                useAppStore.getState().setWorkspaceSpacePinned(workspaceId, space.id, false)
              }
            >
              <PinIcon size={18} />
            </IconButton>
          ) : null}
          {!space ? null : group.sidebarHidden ? (
            <IconButton
              size="xs"
              className="workspace-sidebar__action"
              data-testid={`workspace-space-restore-${workspaceId}-${group.id}`}
              label={`${t('sidebar.restore')}: ${label}`}
              title={t('sidebar.restore')}
              onClick={() => onRestoreSidebarItem?.('space', group.id, label)}
            >
              <EyeOffIcon size={18} />
            </IconButton>
          ) : (
            <IconButton
              size="xs"
              className="workspace-sidebar__action"
              data-testid={`workspace-space-more-${workspaceId}-${group.id}`}
              label={`${t('sidebar.spaceMore')}: ${label}`}
              title={t('sidebar.spaceMore')}
              onClick={event => {
                const rect = event.currentTarget.getBoundingClientRect()
                openMenu(rect.right, rect.bottom)
              }}
            >
              <MoreIcon size={18} />
            </IconButton>
          )}
          {hasAgents ? (
            <IconButton
              size="xs"
              className="workspace-sidebar__action workspace-space-item__toggle"
              data-testid={`workspace-space-toggle-${workspaceId}-${group.id}`}
              label={t(isExpanded ? 'sidebar.foldAgents' : 'sidebar.unfoldAgents')}
              aria-expanded={isExpanded}
              onClick={toggle}
            >
              {isExpanded ? <ChevronDownIcon size={18} /> : <ChevronRightIcon size={18} />}
            </IconButton>
          ) : null}
        </span>
      </div>
      {hasAgents && isExpanded ? (
        <SidebarAgentItems
          workspaceId={workspaceId}
          groupId={group.agents.length > 1 ? group.id : null}
          agentItems={group.agents}
          currentNodeId={currentNodeId}
          onSelectAgentNode={onSelectAgentNode}
          onOpenProjectContextMenu={onOpenProjectContextMenu}
          onRestoreSidebarItem={onRestoreSidebarItem}
        />
      ) : null}
    </div>
  )
}

/** A project's Spaces with the Agents in each, then the Agents that sit in no Space. */
export function SidebarWorkspaceNavigation({
  tree,
  isActive,
  currentNodeId = null,
  collapsedSpaceGroupIds,
  onToggleSpaceGroup,
  ...navigationProps
}: NavigationProps & {
  tree: SidebarProjectTreeModel
  isActive: boolean
  currentNodeId?: string | null
  collapsedSpaceGroupIds: Record<string, boolean>
  onToggleSpaceGroup: (groupKey: string) => void
}): React.JSX.Element {
  const { workspace, projectRootGroup, spaceGroups } = tree
  const spaceIdInView = useRootSpaceIdInView(isActive ? workspace : null)
  // The same worktree listing the canvas's Space frames read (one listing per repository).
  const worktrees = useProjectWorktrees(workspace)
  const renderGroup = (group: SidebarSpaceGroupModel): React.JSX.Element => (
    <SpaceGroup
      key={group.id}
      branch={
        group.space
          ? resolveSpaceBranch(worktrees, workspace.path, group.space.directoryPath)
          : null
      }
      workspaceId={workspace.id}
      group={group}
      isActive={!currentNodeId && group.id === spaceIdInView}
      currentNodeId={isActive ? currentNodeId : null}
      isExpanded={collapsedSpaceGroupIds[`${workspace.id}:${group.id}`] !== true}
      onToggleSpaceGroup={onToggleSpaceGroup}
      {...navigationProps}
    />
  )

  return (
    <div
      className="workspace-item__spaces"
      data-testid={`workspace-project-navigation-${workspace.id}`}
    >
      <SortableContext
        items={spaceGroups.map(group => createSpaceSortableId(workspace.id, group.id))}
        strategy={verticalListSortingStrategy}
      >
        {spaceGroups.map(renderGroup)}
      </SortableContext>
      {projectRootGroup.agents.length > 0 ? renderGroup(projectRootGroup) : null}
    </div>
  )
}

export function WorkspaceItemOverlay({
  tree,
}: {
  tree: SidebarProjectTreeModel
}): React.JSX.Element {
  const { iconId, name } = tree.workspace
  return (
    <div
      className="workspace-sidebar__row workspace-sidebar__row--project workspace-sidebar__row--overlay"
      data-testid="workspace-sidebar-drag-overlay"
      data-cove-sidebar-drag-kind="project"
    >
      <span className="workspace-sidebar__select">
        {iconId ? <ProjectIcon iconId={iconId} className="workspace-item__icon" /> : null}
        <span className="workspace-item__name">{name}</span>
      </span>
    </div>
  )
}

export function SpaceItemOverlay({ group }: { group: SidebarSpaceGroupModel }): React.JSX.Element {
  return (
    <div
      className="workspace-sidebar__row workspace-sidebar__row--overlay workspace-space-item"
      data-testid="workspace-sidebar-drag-overlay"
      data-cove-label-color={group.labelColor ?? undefined}
      data-cove-sidebar-drag-kind="space"
    >
      <span className="workspace-sidebar__select">
        <span className="workspace-space-item__mark" />
        <span className="workspace-space-item__name">{group.name}</span>
      </span>
    </div>
  )
}
