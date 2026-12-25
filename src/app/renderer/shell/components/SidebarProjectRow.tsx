import React from 'react'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  MoreIcon,
  ServerIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { Tooltip } from '@app/renderer/components/ui/Tooltip'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useTranslation } from '@app/renderer/i18n'
import type { ProjectContextMenuState } from '../types'
import type { SidebarProjectTreeModel } from '../utils/sidebarTree'
import { AgentStatusMark } from './AgentStatusMark'
import { ProjectIcon } from './ProjectIcon'
import { sidebarSortableTransition } from './SidebarDnd'
import type { WorkspaceMountDetails } from '../hooks/useWorkspaceMountSummaries'

/**
 * A project other than the current one: its name, and whether somebody in it needs you or works.
 * Clicking it switches to it; its chevron shows its tree in place without switching.
 */
export function SidebarProjectRow({
  workspace,
  remote,
  waitingAgentCount,
  workingAgentCount,
  isUnfolded,
  onToggleUnfolded,
  onSelectWorkspace,
  onOpenProjectContextMenu,
  children,
}: {
  workspace: Pick<SidebarProjectTreeModel['workspace'], 'id' | 'name' | 'iconId'>
  remote: WorkspaceMountDetails['remote']
  waitingAgentCount: number
  workingAgentCount: number
  isUnfolded: boolean
  onToggleUnfolded: () => void
  onSelectWorkspace: (workspaceId: string) => void
  onOpenProjectContextMenu: (state: ProjectContextMenuState) => void
  /** The project's tree, while it is unfolded. */
  children?: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const details = [
    workspace.name,
    remote ? `${t('sidebar.remoteProject')}: ${remote.displayName}\n${remote.rootPath}` : '',
    waitingAgentCount ? t('sidebar.agentsNeedInput', { count: waitingAgentCount }) : '',
    workingAgentCount ? t('sidebar.agentsWorking', { count: workingAgentCount }) : '',
  ]
    .filter(Boolean)
    .join('\n')
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: workspace.id,
    transition: sidebarSortableTransition,
    data: { kind: 'project', workspaceId: workspace.id },
  })
  const openMenu = (x: number, y: number): void => {
    onOpenProjectContextMenu({
      workspaceId: workspace.id,
      x,
      y,
      target: { kind: 'project', workspaceId: workspace.id },
    })
  }

  return (
    <div
      ref={setNodeRef}
      className="workspace-item-group"
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
      }}
    >
      <div className="workspace-sidebar__row workspace-sidebar__row--project">
        <Tooltip content={details} describe={false}>
          <button
            type="button"
            data-cove-part="sidebar-project"
            className="workspace-sidebar__select workspace-item"
            data-testid={`workspace-item-${workspace.id}`}
            aria-label={details}
            {...attributes}
            {...listeners}
            onClick={() => onSelectWorkspace(workspace.id)}
            onContextMenu={event => {
              event.preventDefault()
              openMenu(event.clientX, event.clientY)
            }}
          >
            {workspace.iconId ? (
              <ProjectIcon iconId={workspace.iconId} className="workspace-item__icon" />
            ) : null}
            <span className="workspace-item__name">{workspace.name}</span>
            {remote ? (
              <span
                className="workspace-item__remote"
                data-testid={`workspace-project-remote-${workspace.id}`}
              >
                <ServerIcon size={12} />
              </span>
            ) : null}
            <span className="workspace-sidebar__rest">
              {waitingAgentCount > 0 ? (
                <span
                  className="workspace-item__attention"
                  data-testid={`workspace-project-attention-${workspace.id}`}
                >
                  <AgentStatusMark state="waiting" />
                  {waitingAgentCount > 1 ? (
                    <span>{waitingAgentCount > 99 ? '99+' : waitingAgentCount}</span>
                  ) : null}
                </span>
              ) : workingAgentCount > 0 ? (
                <span
                  className="workspace-item__working"
                  data-testid={`workspace-project-working-${workspace.id}`}
                >
                  <AgentStatusMark state="working" />
                </span>
              ) : null}
            </span>
          </button>
        </Tooltip>
        <span className="workspace-sidebar__actions">
          <IconButton
            size="xs"
            className="workspace-sidebar__action"
            data-testid={`workspace-project-more-${workspace.id}`}
            label={`${t('sidebar.projectMore')}: ${workspace.name}`}
            title={t('sidebar.projectMore')}
            onClick={event => {
              const rect = event.currentTarget.getBoundingClientRect()
              openMenu(rect.right, rect.bottom)
            }}
          >
            <MoreIcon size={18} />
          </IconButton>
          <IconButton
            size="xs"
            className="workspace-sidebar__action"
            data-testid={`workspace-project-unfold-${workspace.id}`}
            label={t(isUnfolded ? 'sidebar.collapseProjectTree' : 'sidebar.expandProjectTree')}
            aria-expanded={isUnfolded}
            onClick={onToggleUnfolded}
          >
            {isUnfolded ? <ChevronDownIcon size={18} /> : <ChevronRightIcon size={18} />}
          </IconButton>
        </span>
      </div>
      {children}
    </div>
  )
}
