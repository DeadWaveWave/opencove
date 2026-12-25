import React from 'react'
import { agentAttentionLabelKey } from '@contexts/workspace/presentation/renderer/utils/agentAttentionLabel'
import { EyeOffIcon, MoreIcon, PinIcon } from '@app/renderer/components/ui/pixelIcons'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useTranslation } from '@app/renderer/i18n'
import { AGENT_PROVIDER_LABEL } from '@contexts/settings/domain/agentSettings'
import { toRelativeTime } from '../utils/format'
import type { SidebarAgentItemModel } from '../utils/sidebarAgents'
import type { ProjectContextMenuState } from '../types'
import { AgentStatusMark, type AgentMarkState } from './AgentStatusMark'
import { createAgentSortableId, sidebarSortableTransition } from './SidebarDnd'
import { resolveAgentTreatedProvider } from '@contexts/workspace/presentation/renderer/utils/terminalAgentOverlay'
import {
  resolveAgentPresentation,
  resolveAgentPresentationProvider,
} from '@contexts/workspace/presentation/renderer/utils/agentPresentation'
import { NodeKindIcon } from '@contexts/workspace/presentation/renderer/components/shared/NodeKindIcon'
import { useAppStore } from '../store/useAppStore'
import {
  setSidebarAgentPinned,
  sidebarVisibilityKey,
} from '@contexts/settings/domain/sidebarViewSettings'

type TranslateFn = ReturnType<typeof useTranslation>['t']

/** An Agent that is not running says what its window says: ended, failed or stopped, not "standby". */
function resolveSidebarAgentStatusLabel(
  item: SidebarAgentItemModel,
  t: TranslateFn,
): { text: string; tone: string } {
  if (item.status === 'standby') {
    const runtime = resolveAgentPresentation(item.node.data).status
    if (runtime === 'exited' || runtime === 'failed' || runtime === 'stopped') {
      return {
        text: t(`agentRuntime.${runtime}`),
        tone: runtime === 'failed' ? 'failed' : 'ended',
      }
    }
  }
  return {
    text: t(
      item.status === 'waiting' ? agentAttentionLabelKey(item) : `sidebar.status.${item.status}`,
    ),
    tone: item.status,
  }
}

/** What the row's right end shows; an Agent at rest shows nothing. */
function resolveSidebarAgentMark(item: SidebarAgentItemModel, tone: string): AgentMarkState | null {
  if (item.status === 'waiting') {
    return item.needsYouSinceMs === undefined ? 'waiting' : 'finished'
  }
  return item.status === 'working' ? 'working' : tone === 'failed' ? 'failed' : null
}

function SidebarAgentItemContent({ item }: { item: SidebarAgentItemModel }): React.JSX.Element {
  const { t } = useTranslation()
  const { text: statusText, tone } = resolveSidebarAgentStatusLabel(item, t)
  const mark = resolveSidebarAgentMark(item, tone)

  return (
    <>
      <NodeKindIcon
        kind="agent"
        provider={resolveAgentPresentationProvider(item.node.data)}
        className="workspace-agent-item__kind"
      />
      <span className="workspace-agent-item__title">{item.displayTitle}</span>
      <span
        className={`workspace-sidebar__rest workspace-agent-item__status workspace-agent-item__status--${tone}`}
      >
        {mark ? <AgentStatusMark state={mark} sessionId={item.node.data.sessionId} /> : null}
        <span className="workspace-agent-item__status-label cove-visually-hidden">
          {statusText}
        </span>
      </span>
    </>
  )
}

function SidebarAgentItem({
  workspaceId,
  groupId,
  item,
  isCurrent,
  onSelectAgentNode,
  onOpenProjectContextMenu,
  onRestoreSidebarItem,
}: {
  workspaceId: string
  groupId: string | null
  item: SidebarAgentItemModel
  isCurrent: boolean
  onSelectAgentNode: (workspaceId: string, nodeId: string) => void
  onOpenProjectContextMenu: (state: ProjectContextMenuState) => void
  onRestoreSidebarItem?: (kind: 'space' | 'agent', id: string, name: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { node, displayTitle, effectiveLabelColor } = item
  const provider = resolveAgentTreatedProvider(node)
  const agentVisibilityKey = sidebarVisibilityKey(workspaceId, node.id)
  const isPinned = useAppStore(
    state => state.agentSettings.sidebarView.pinnedAgentIds?.[agentVisibilityKey] === true,
  )
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: groupId ? createAgentSortableId(workspaceId, groupId, node.id) : node.id,
    disabled: groupId === null,
    transition: sidebarSortableTransition,
    data: groupId ? { kind: 'agent', workspaceId, groupId, nodeId: node.id } : undefined,
  })
  const openMenu = (x: number, y: number): void =>
    onOpenProjectContextMenu({
      workspaceId,
      x,
      y,
      target: { kind: 'agent', workspaceId, nodeId: node.id },
    })

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
      }}
      data-cove-part="sidebar-agent"
      className="workspace-sidebar__row workspace-sidebar__row--agent workspace-agent-item"
      data-cove-label-color={effectiveLabelColor ?? undefined}
      data-sidebar-hidden={item.sidebarHidden || undefined}
    >
      <button
        type="button"
        className="workspace-sidebar__select workspace-agent-item__select"
        data-testid={`workspace-agent-item-${workspaceId}-${node.id}`}
        data-cove-label-color={effectiveLabelColor ?? undefined}
        aria-current={isCurrent ? 'location' : undefined}
        title={[
          provider ? AGENT_PROVIDER_LABEL[provider] : t('sidebar.fallbackAgentLabel'),
          item.displayTitle,
          resolveSidebarAgentStatusLabel(item, t).text,
          toRelativeTime(node.data.startedAt),
        ].join(' · ')}
        onClick={() => onSelectAgentNode(workspaceId, node.id)}
        onContextMenu={event => {
          event.preventDefault()
          openMenu(event.clientX, event.clientY)
        }}
        {...(groupId ? attributes : {})}
        {...(groupId ? listeners : {})}
      >
        <SidebarAgentItemContent item={item} />
      </button>
      <span className="workspace-sidebar__actions">
        {isPinned ? (
          <IconButton
            size="xs"
            className="workspace-sidebar__action workspace-agent-item__pin"
            data-testid={`workspace-agent-unpin-${workspaceId}-${node.id}`}
            label={t('projectContextMenu.unpinAgent')}
            onClick={() => {
              useAppStore.getState().setAgentSettings(previous => ({
                ...previous,
                sidebarView: setSidebarAgentPinned(
                  previous.sidebarView,
                  workspaceId,
                  node.id,
                  false,
                ),
              }))
            }}
          >
            <PinIcon size={18} />
          </IconButton>
        ) : null}
        {item.sidebarHiddenBySpace ? null : item.sidebarHidden ? (
          <IconButton
            size="xs"
            className="workspace-sidebar__action"
            data-testid={`workspace-agent-restore-${workspaceId}-${node.id}`}
            label={`${t('sidebar.restore')}: ${displayTitle}`}
            title={t('sidebar.restore')}
            onClick={() => onRestoreSidebarItem?.('agent', node.id, displayTitle)}
          >
            <EyeOffIcon size={18} />
          </IconButton>
        ) : (
          <IconButton
            size="xs"
            className="workspace-sidebar__action"
            data-testid={`workspace-agent-more-${workspaceId}-${node.id}`}
            label={`${t('sidebar.agentMore')}: ${displayTitle}`}
            title={t('sidebar.agentMore')}
            onClick={event => {
              const rect = event.currentTarget.getBoundingClientRect()
              openMenu(rect.right, rect.bottom)
            }}
          >
            <MoreIcon size={18} />
          </IconButton>
        )}
      </span>
    </div>
  )
}

export function SidebarAgentItems({
  workspaceId,
  groupId = null,
  agentItems,
  currentNodeId = null,
  onSelectAgentNode,
  onOpenProjectContextMenu,
  onRestoreSidebarItem,
}: {
  workspaceId: string
  groupId?: string | null
  agentItems: SidebarAgentItemModel[]
  currentNodeId?: string | null
  onSelectAgentNode: (workspaceId: string, nodeId: string) => void
  onOpenProjectContextMenu: (state: ProjectContextMenuState) => void
  onRestoreSidebarItem?: (kind: 'space' | 'agent', id: string, name: string) => void
}): React.JSX.Element | null {
  if (agentItems.length === 0) {
    return null
  }
  const content = (
    <div className="workspace-item__agents">
      {agentItems.map(item => (
        <SidebarAgentItem
          key={item.node.id}
          workspaceId={workspaceId}
          groupId={groupId}
          item={item}
          isCurrent={item.node.id === currentNodeId}
          onSelectAgentNode={onSelectAgentNode}
          onOpenProjectContextMenu={onOpenProjectContextMenu}
          onRestoreSidebarItem={onRestoreSidebarItem}
        />
      ))}
    </div>
  )
  return groupId ? (
    <SortableContext
      items={agentItems.map(item => createAgentSortableId(workspaceId, groupId, item.node.id))}
      strategy={verticalListSortingStrategy}
    >
      {content}
    </SortableContext>
  ) : (
    content
  )
}

export function SidebarAgentItemOverlay({
  item,
}: {
  item: SidebarAgentItemModel
}): React.JSX.Element {
  return (
    <div
      className="workspace-sidebar__row workspace-sidebar__row--overlay workspace-agent-item"
      data-testid="workspace-sidebar-drag-overlay"
      data-cove-label-color={item.effectiveLabelColor ?? undefined}
      data-cove-sidebar-drag-kind="agent"
    >
      <span className="workspace-sidebar__select">
        <SidebarAgentItemContent item={item} />
      </span>
    </div>
  )
}
