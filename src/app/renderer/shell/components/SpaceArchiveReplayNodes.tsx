import React from 'react'
import type { NodeProps, Node as ReactFlowNode } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import type { AgentProvider } from '@contexts/settings/domain/agentSettings'
import type { LabelColor, NodeLabelColorOverride } from '@shared/types/labelColor'
import type {
  AgentRuntimeStatus,
  SpaceArchiveNodeSnapshot,
  SpaceArchiveRecord,
  SpaceArchiveSpaceSnapshot,
} from '@contexts/workspace/presentation/renderer/types'
import { providerLabel } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/helpers'
import { getStatusPillTone } from '@contexts/workspace/presentation/renderer/components/terminalNode/status'
import { StatusPill } from '@app/renderer/components/ui/StatusPill'
import { ArchivedTaskNode, type ArchivedTaskNodeType } from './SpaceArchiveReplayTaskNode'
import { getSpaceArchiveRecordSpaces } from '@contexts/workspace/presentation/renderer/utils/spaceArchiveRecords'

type TerminalLikeNodeData =
  | {
      kind: 'terminal'
      title: string
      labelColor: LabelColor | null
    }
  | {
      kind: 'agent'
      title: string
      status: AgentRuntimeStatus | null
      labelColor: LabelColor | null
      provider: AgentProvider | null
      model: string | null
      effectiveModel: string | null
      resumeSessionId: string | null
      resumeSessionIdVerified: boolean
      executionDirectory: string | null
      expectedDirectory: string | null
    }

type NoteNodeData = {
  kind: 'note'
  title: string
  text: string
  labelColor: LabelColor | null
}

type SpaceBoundsNodeData = {
  kind: 'spaceBounds'
}

type TerminalLikeNode = ReactFlowNode<TerminalLikeNodeData, 'terminalLike'>
type ArchivedNoteNodeType = ReactFlowNode<NoteNodeData, 'archivedNote'>
type SpaceBoundsNodeType = ReactFlowNode<SpaceBoundsNodeData, 'spaceBounds'>

export type SpaceArchiveReplayNode =
  | TerminalLikeNode
  | ArchivedTaskNodeType
  | ArchivedNoteNodeType
  | SpaceBoundsNodeType

function resolveEffectiveLabelColor({
  spaceLabelColor,
  override,
}: {
  spaceLabelColor: LabelColor | null
  override: NodeLabelColorOverride
}): LabelColor | null {
  if (override === 'none') {
    return null
  }

  if (override) {
    return override
  }

  return spaceLabelColor
}

function stopReactFlowInteraction(event: React.SyntheticEvent): void {
  event.stopPropagation()
}

function ArchivedTerminalLikeNode({ data }: NodeProps<TerminalLikeNode>): React.JSX.Element {
  const { t } = useTranslation()
  const isAgentNode = data.kind === 'agent'
  const agentStatus = isAgentNode ? data.status : null

  const statusLabel = (() => {
    switch (agentStatus) {
      case 'standby':
        return t('agentRuntime.standby')
      case 'exited':
        return t('agentRuntime.exited')
      case 'failed':
        return t('agentRuntime.failed')
      case 'stopped':
        return t('agentRuntime.stopped')
      case 'restoring':
        return t('agentRuntime.restoring')
      case 'waiting':
        return t('agentRuntime.waiting')
      case 'running':
      case null:
        return t('agentRuntime.working')
    }
  })()

  return (
    <div
      className="terminal-node nowheel space-archive-replay__terminal"
      style={{ width: '100%', height: '100%' }}
      data-testid="space-archives-window-replay-node"
      data-node-kind={data.kind}
    >
      <div className="terminal-node__header" data-node-drag-handle="true">
        {data.labelColor ? (
          <span
            className="cove-label-dot cove-label-dot--solid"
            data-cove-label-color={data.labelColor}
            aria-hidden="true"
          />
        ) : null}
        <span className="terminal-node__title">{data.title}</span>

        {isAgentNode ? (
          <div className="terminal-node__header-badges">
            <StatusPill tone={getStatusPillTone(agentStatus)} className="terminal-node__status">
              {statusLabel}
            </StatusPill>
          </div>
        ) : null}
      </div>

      <div className="terminal-node__terminal space-archive-replay__terminal-body">
        {isAgentNode ? (
          <div className="space-archive-replay__agent-meta nodrag nopan nowheel">
            <div className="space-archive-replay__agent-meta-row">
              <span className="space-archive-replay__agent-meta-label">
                {t('spaceArchivesWindow.fields.provider')}
              </span>
              <span className="space-archive-replay__agent-meta-value nodrag nopan space-archive-replay__selectable">
                {data.provider ? providerLabel(data.provider) : '—'}
              </span>
            </div>

            <div className="space-archive-replay__agent-meta-row">
              <span className="space-archive-replay__agent-meta-label">
                {t('spaceArchivesWindow.fields.model')}
              </span>
              <span className="space-archive-replay__agent-meta-value nodrag nopan space-archive-replay__selectable">
                {data.effectiveModel ?? data.model ?? t('taskNode.defaultModel')}
              </span>
            </div>

            <div className="space-archive-replay__agent-meta-row">
              <span className="space-archive-replay__agent-meta-label">
                {t('spaceArchivesWindow.fields.sessionId')}
              </span>
              <span className="space-archive-replay__agent-meta-value nodrag nopan space-archive-replay__selectable">
                {data.resumeSessionId ?? '—'}
                {data.resumeSessionIdVerified ? (
                  <span className="space-archive-replay__agent-meta-chip">
                    {t('spaceArchivesWindow.fields.sessionVerified')}
                  </span>
                ) : null}
              </span>
            </div>

            <div className="space-archive-replay__agent-meta-row">
              <span className="space-archive-replay__agent-meta-label">
                {t('spaceArchivesWindow.fields.executionDirectory')}
              </span>
              <span className="space-archive-replay__agent-meta-value nodrag nopan space-archive-replay__selectable">
                {data.executionDirectory ?? '—'}
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function ArchivedNoteNode({ data }: NodeProps<ArchivedNoteNodeType>): React.JSX.Element {
  const { t } = useTranslation()

  return (
    <div
      className="note-node nowheel space-archive-replay__note"
      style={{ width: '100%', height: '100%' }}
      data-testid="space-archives-window-replay-node"
      data-node-kind="note"
    >
      <div className="note-node__header" data-node-drag-handle="true">
        {data.labelColor ? (
          <span
            className="cove-label-dot cove-label-dot--solid"
            data-cove-label-color={data.labelColor}
            aria-hidden="true"
          />
        ) : null}
        <span className="note-node__title">{t('noteNode.title')}</span>
      </div>

      <textarea
        className="note-node__textarea nodrag nopan nowheel space-archive-replay__note-text space-archive-replay__selectable"
        value={data.text}
        readOnly
        spellCheck={false}
        onPointerDownCapture={stopReactFlowInteraction}
        onPointerDown={stopReactFlowInteraction}
        onClick={stopReactFlowInteraction}
        onWheel={stopReactFlowInteraction}
      />
    </div>
  )
}

function SpaceBoundsNode(_props: NodeProps<SpaceBoundsNodeType>): React.JSX.Element | null {
  return null
}

export function hasArchiveNodeFrame(
  node: SpaceArchiveNodeSnapshot,
): node is SpaceArchiveNodeSnapshot & { frame: NonNullable<SpaceArchiveNodeSnapshot['frame']> } {
  return node.frame !== null
}

export function toSpaceArchiveReplayNodes(record: SpaceArchiveRecord): SpaceArchiveReplayNode[] {
  const nodesWithFrame = record.nodes.filter(hasArchiveNodeFrame)
  const shouldRenderNodes = nodesWithFrame.length === record.nodes.length
  const snapshotById = new Map(record.nodes.map(snapshot => [snapshot.id, snapshot] as const))
  const archivedSpaces = getSpaceArchiveRecordSpaces(record)
  const owningSpaceByNodeId = resolveOwningSpaceByNodeId(archivedSpaces)

  const replayNodes: SpaceArchiveReplayNode[] = []

  for (const space of archivedSpaces) {
    if (!space.rect) {
      continue
    }

    replayNodes.push({
      id: `space-bounds:${record.id}:${space.id}`,
      type: 'spaceBounds',
      position: { x: space.rect.x, y: space.rect.y },
      data: { kind: 'spaceBounds' },
      style: {
        width: space.rect.width,
        height: space.rect.height,
        opacity: 0,
        pointerEvents: 'none',
      },
      draggable: false,
      selectable: false,
      focusable: false,
    })
  }

  if (!shouldRenderNodes) {
    return replayNodes
  }

  for (const node of nodesWithFrame) {
    const owningSpace = owningSpaceByNodeId.get(node.id) ?? null
    const effectiveLabelColor = resolveEffectiveLabelColor({
      spaceLabelColor: owningSpace?.labelColor ?? record.space.labelColor ?? null,
      override: node.labelColorOverride,
    })

    if (node.kind === 'terminal' || node.kind === 'agent') {
      replayNodes.push({
        id: node.id,
        type: 'terminalLike',
        position: { x: node.frame.position.x, y: node.frame.position.y },
        data: {
          ...(node.kind === 'agent'
            ? {
                kind: 'agent' as const,
                title: node.title,
                status: node.status,
                labelColor: effectiveLabelColor,
                provider: node.provider,
                model: node.model,
                effectiveModel: node.effectiveModel,
                resumeSessionId: node.resumeSessionId,
                resumeSessionIdVerified: node.resumeSessionIdVerified === true,
                executionDirectory: node.executionDirectory,
                expectedDirectory: node.expectedDirectory,
              }
            : {
                kind: 'terminal' as const,
                title: node.title,
                labelColor: effectiveLabelColor,
              }),
        },
        style: {
          width: node.frame.size.width,
          height: node.frame.size.height,
          pointerEvents: 'all',
        },
        draggable: false,
        selectable: false,
        focusable: false,
      })
      continue
    }

    if (node.kind === 'task') {
      const linkedAgentSnapshot = node.linkedAgentNodeId
        ? (snapshotById.get(node.linkedAgentNodeId) ?? null)
        : null
      const linkedAgent =
        linkedAgentSnapshot && linkedAgentSnapshot.kind === 'agent' ? linkedAgentSnapshot : null

      replayNodes.push({
        id: node.id,
        type: 'archivedTask',
        position: { x: node.frame.position.x, y: node.frame.position.y },
        data: {
          kind: 'task',
          title: node.title,
          requirement: node.requirement,
          status: node.status,
          priority: node.priority,
          tags: node.tags,
          labelColor: effectiveLabelColor,
          linkedAgent: linkedAgent
            ? {
                nodeId: linkedAgent.id,
                title: linkedAgent.title,
                status: linkedAgent.status,
                provider: linkedAgent.provider,
                model: linkedAgent.model,
                effectiveModel: linkedAgent.effectiveModel,
                resumeSessionId: linkedAgent.resumeSessionId,
                resumeSessionIdVerified: linkedAgent.resumeSessionIdVerified === true,
                startedAt: linkedAgent.startedAt,
              }
            : null,
        },
        style: {
          width: node.frame.size.width,
          height: node.frame.size.height,
          pointerEvents: 'all',
        },
        draggable: false,
        selectable: false,
        focusable: false,
      })
      continue
    }

    if (node.kind === 'note') {
      replayNodes.push({
        id: node.id,
        type: 'archivedNote',
        position: { x: node.frame.position.x, y: node.frame.position.y },
        data: {
          kind: 'note',
          title: node.title,
          text: node.text,
          labelColor: effectiveLabelColor,
        },
        style: {
          width: node.frame.size.width,
          height: node.frame.size.height,
          pointerEvents: 'all',
        },
        draggable: false,
        selectable: false,
        focusable: false,
      })
    }
  }

  return replayNodes
}

function resolveOwningSpaceByNodeId(
  spaces: SpaceArchiveSpaceSnapshot[],
): Map<string, SpaceArchiveSpaceSnapshot> {
  const result = new Map<string, SpaceArchiveSpaceSnapshot>()

  for (const space of spaces) {
    for (const nodeId of space.nodeIds) {
      if (!result.has(nodeId)) {
        result.set(nodeId, space)
      }
    }
  }

  return result
}

export const spaceArchiveReplayNodeTypes = {
  terminalLike: ArchivedTerminalLikeNode,
  archivedTask: ArchivedTaskNode,
  archivedNote: ArchivedNoteNode,
  spaceBounds: SpaceBoundsNode,
}
