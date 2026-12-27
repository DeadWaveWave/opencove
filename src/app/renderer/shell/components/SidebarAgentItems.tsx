import React from 'react'
import { agentAttentionLabelKey } from '@contexts/workspace/presentation/renderer/utils/agentAttentionLabel'
import {
  CircleIcon,
  EyeOffIcon,
  MoreIcon,
  PauseIcon,
  PinIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useTranslation } from '@app/renderer/i18n'
import { AGENT_PROVIDER_LABEL } from '@contexts/settings/domain/agentSettings'
import { KindTile } from '@app/renderer/components/ui/KindTile'
import { toRelativeTime } from '../utils/format'
import type { SidebarAgentItemModel } from '../utils/sidebarAgents'
import type { ProjectContextMenuState } from '../types'
import { createAgentSortableId, sidebarSortableTransition } from './SidebarDnd'
import { resolveAgentTreatedProvider } from '@contexts/workspace/presentation/renderer/utils/terminalAgentOverlay'
import {
  resolveAgentPresentation,
  resolveAgentPresentationProvider,
} from '@contexts/workspace/presentation/renderer/utils/agentPresentation'
import { resolveAgentTitlePresentation } from '@contexts/workspace/presentation/renderer'
import { NodeKindIcon } from '@contexts/workspace/presentation/renderer/components/shared/NodeKindIcon'
import { useAppStore } from '../store/useAppStore'
import {
  setSidebarAgentPinned,
  sidebarVisibilityKey,
} from '@contexts/settings/domain/sidebarViewSettings'

type TranslateFn = ReturnType<typeof useTranslation>['t']

/** The row names a session as its window does: "New session" until it has a real title. */
function resolveSidebarAgentTitle(item: SidebarAgentItemModel, t: TranslateFn): string {
  if (item.followsLinkedTask) {
    return item.displayTitle
  }
  const presentation = resolveAgentTitlePresentation(item.node.data, t('common.defaultModel'))
  return presentation?.kind === 'placeholder'
    ? t('terminalNode.newSessionTitle')
    : item.displayTitle
}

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

function SidebarAgentItemContent({ item }: { item: SidebarAgentItemModel }): React.JSX.Element {
  const { t } = useTranslation()
  const { text: statusText, tone } = resolveSidebarAgentStatusLabel(item, t)
  const StatusIcon =
    item.status === 'working' ? null : item.status === 'waiting' ? PauseIcon : CircleIcon

  return (
    <>
      <KindTile kind="ai" size="sm" className="workspace-agent-item__kind">
        <NodeKindIcon kind="agent" provider={resolveAgentPresentationProvider(item.node.data)} />
      </KindTile>
      <span className="workspace-agent-item__copy">
        <span className="workspace-agent-item__title">{resolveSidebarAgentTitle(item, t)}</span>
        <span
          className={`workspace-agent-item__status workspace-agent-item__status--agent workspace-agent-item__status--${tone}`}
          title={statusText}
        >
          {StatusIcon ? <StatusIcon size={12} /> : null}
          <span className="workspace-agent-item__status-label">{statusText}</span>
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
      className={`workspace-agent-item workspace-agent-item--sidebar${isDragging ? ' workspace-agent-item--dragging' : ''}`}
      data-cove-label-color={effectiveLabelColor ?? undefined}
      data-sidebar-hidden={item.sidebarHidden || undefined}
    >
      <button
        type="button"
        className="workspace-agent-item__select"
        data-testid={`workspace-agent-item-${workspaceId}-${node.id}`}
        data-cove-label-color={effectiveLabelColor ?? undefined}
        aria-current={isCurrent ? 'location' : undefined}
        title={[
          provider ? AGENT_PROVIDER_LABEL[provider] : t('sidebar.fallbackAgentLabel'),
          resolveSidebarAgentTitle(item, t),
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
      {isPinned ? (
        <button
          type="button"
          className="workspace-sidebar__more workspace-agent-item__pin"
          data-testid={`workspace-agent-unpin-${workspaceId}-${node.id}`}
          aria-label={t('projectContextMenu.unpinAgent')}
          title={t('projectContextMenu.unpinAgent')}
          onClick={event => {
            event.preventDefault()
            event.stopPropagation()
            useAppStore.getState().setAgentSettings(previous => ({
              ...previous,
              sidebarView: setSidebarAgentPinned(previous.sidebarView, workspaceId, node.id, false),
            }))
          }}
        >
          <PinIcon size={18} />
        </button>
      ) : null}
      {item.sidebarHidden && !item.sidebarHiddenBySpace ? (
        <button
          type="button"
          className="workspace-sidebar__more workspace-sidebar__restore"
          data-testid={`workspace-agent-restore-${workspaceId}-${node.id}`}
          aria-label={`${t('sidebar.restore')}: ${displayTitle}`}
          title={t('sidebar.restore')}
          onClick={() => onRestoreSidebarItem?.('agent', node.id, displayTitle)}
        >
          <EyeOffIcon size={18} />
        </button>
      ) : !item.sidebarHiddenBySpace ? (
        <button
          type="button"
          className="workspace-sidebar__more workspace-sidebar__row-more"
          data-testid={`workspace-agent-more-${workspaceId}-${node.id}`}
          aria-label={`${t('sidebar.agentMore')}: ${displayTitle}`}
          title={t('sidebar.agentMore')}
          onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect()
            openMenu(rect.right, rect.bottom)
          }}
        >
          <MoreIcon size={18} />
        </button>
      ) : null}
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
  showOwningSpacePill?: boolean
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
  showOwningSpacePill?: boolean
}): React.JSX.Element {
  return (
    <div
      data-cove-part="sidebar-agent"
      className="workspace-agent-item workspace-agent-item--sidebar workspace-agent-item--drag-overlay"
      data-testid="workspace-sidebar-drag-overlay"
      data-cove-label-color={item.effectiveLabelColor ?? undefined}
      data-cove-sidebar-drag-kind="agent"
    >
      <span className="workspace-agent-item__select">
        <SidebarAgentItemContent item={item} />
      </span>
    </div>
  )
}
