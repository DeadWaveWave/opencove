import { Button } from '@app/renderer/components/ui/Button'
import { StatusPill } from '@app/renderer/components/ui/StatusPill'
import { WarningIcon } from '@app/renderer/components/ui/pixelIcons'
import { RoleNodeRunFooter } from './RoleNodeRunFooter'
import { NodeKindIcon } from './shared/NodeKindIcon'
import { WindowHeader } from './shared/WindowHeader'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { JSX } from 'react'
import { Handle, Position } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import { AGENT_PROVIDER_LABEL, type AgentProvider } from '@contexts/settings/domain/agentSettings'
import type { NodeFrame, Point, RoleNodeData } from '../types'
import { NodeResizeHandles } from './shared/NodeResizeHandles'
import { useNodeFrameResize } from '../utils/nodeFrameResize'
import { resolveCanonicalNodeMinSize } from '../utils/workspaceNodeSizing'
import { shouldStopWheelPropagation } from './taskNode/helpers'
import { isWindowHeader } from './shared/windowTitleGesture'

const EMPTY_IDS: ReadonlySet<string> = new Set()

interface RoleNodeInteractionOptions {
  normalizeViewport?: boolean
  selectNode?: boolean
  shiftKey?: boolean
}

interface RoleNodeProps {
  title: string
  role: RoleNodeData
  position: Point
  width: number
  height: number
  providerOptions: AgentProvider[]
  selectedProvider: AgentProvider
  lastError: string | null
  /** The project no longer has this role: the window keeps its own copy and offers to restore it. */
  isDefinitionMissing?: boolean
  /** A run from this window is starting its agent: Run waits for it. */
  isLaunching?: boolean
  /** Agent windows from this role's runs that are still on the canvas. */
  liveAgentNodeIds?: ReadonlySet<string>
  onClose: () => void
  onProviderChange: (provider: AgentProvider) => void
  onInputSave: (input: string) => void
  onRun: (input: string) => void
  onLocateAgent?: (agentNodeId: string) => void
  onRestoreDefinition?: () => void
  onResize: (frame: NodeFrame) => void
  onInteractionStart?: (options?: RoleNodeInteractionOptions) => void
}

export function RoleNode({
  title,
  role,
  position,
  width,
  height,
  providerOptions,
  selectedProvider,
  lastError,
  isDefinitionMissing = false,
  isLaunching = false,
  liveAgentNodeIds = EMPTY_IDS,
  onClose,
  onProviderChange,
  onInputSave,
  onRun,
  onLocateAgent,
  onRestoreDefinition,
  onResize,
  onInteractionStart,
}: RoleNodeProps): JSX.Element {
  const { t } = useTranslation()
  const [inputDraft, setInputDraft] = useState(role.input)
  const { draftFrame, handleResizePointerDown } = useNodeFrameResize({
    position,
    width,
    height,
    minSize: resolveCanonicalNodeMinSize('role'),
    onResize,
  })

  useEffect(() => {
    setInputDraft(role.input)
  }, [role.input])

  const commitInput = useCallback(() => {
    if (inputDraft !== role.input) {
      onInputSave(inputDraft)
    }
  }, [inputDraft, onInputSave, role.input])

  const renderedFrame = draftFrame ?? {
    position,
    size: { width, height },
  }
  const style = useMemo(
    () => ({
      width: renderedFrame.size.width,
      height: renderedFrame.size.height,
      transform:
        renderedFrame.position.x !== position.x || renderedFrame.position.y !== position.y
          ? `translate(${renderedFrame.position.x - position.x}px, ${renderedFrame.position.y - position.y}px)`
          : undefined,
    }),
    [
      position.x,
      position.y,
      renderedFrame.position.x,
      renderedFrame.position.y,
      renderedFrame.size.height,
      renderedFrame.size.width,
    ],
  )

  const latestRun = role.runHistory[0] ?? null
  const isLatestAgentOpen = Boolean(
    latestRun?.agentNodeId && liveAgentNodeIds.has(latestRun.agentNodeId),
  )
  const run = (): void => {
    if (isLaunching) {
      return
    }

    commitInput()
    onRun(inputDraft)
  }

  return (
    <div
      className="role-node nowheel"
      data-cove-part="window"
      data-cove-kind="role"
      style={style}
      data-testid="role-node"
      onClickCapture={event => {
        if (event.button !== 0 || !(event.target instanceof Element)) {
          return
        }

        if (event.target.closest('.role-node__input')) {
          event.stopPropagation()
          onInteractionStart?.({
            normalizeViewport: true,
            selectNode: false,
            shiftKey: event.shiftKey,
          })
          return
        }

        if (event.target.closest('.nodrag, button, input, textarea, select, a')) {
          return
        }

        event.stopPropagation()
        onInteractionStart?.({
          normalizeViewport: !isWindowHeader(event.target),
          shiftKey: event.shiftKey,
        })
      }}
      onWheel={event => {
        if (shouldStopWheelPropagation(event.currentTarget)) {
          event.stopPropagation()
        }
      }}
    >
      <Handle type="target" position={Position.Left} className="workspace-node-handle" />
      <Handle type="source" position={Position.Right} className="workspace-node-handle" />
      <WindowHeader
        className="role-node__header"
        kind="ai"
        icon={<NodeKindIcon kind="role" />}
        title={
          <span
            className="role-node__title"
            data-cove-part="window-title"
            data-testid="role-node-title"
          >
            {title.trim().length > 0 ? title : role.roleName}
          </span>
        }
        status={
          isDefinitionMissing ? (
            <StatusPill tone="failed" data-testid="role-node-deleted-badge">
              {t('roleNode.deletedBadge')}
            </StatusPill>
          ) : (
            <span className="role-node__meta">{AGENT_PROVIDER_LABEL[selectedProvider]}</span>
          )
        }
        close={{ label: t('roleNode.deleteRoleNode'), className: 'role-node__close', onClose }}
      />

      {role.roleDescription.trim().length > 0 ? (
        <p className="role-node__description">{role.roleDescription}</p>
      ) : null}

      <label className="role-node__field role-node__field--compact">
        <span>{t('roleNode.agent')}</span>
        <select
          className="role-node__provider nodrag"
          data-testid="role-node-provider"
          value={selectedProvider}
          onPointerDownCapture={event => {
            event.stopPropagation()
          }}
          onClick={event => {
            event.stopPropagation()
          }}
          onChange={event => {
            onProviderChange(event.target.value as AgentProvider)
          }}
        >
          {providerOptions.map(provider => (
            <option key={provider} value={provider}>
              {AGENT_PROVIDER_LABEL[provider]}
            </option>
          ))}
        </select>
      </label>

      <label className="role-node__field">
        <span>{t('roleNode.input')}</span>
        <textarea
          className="role-node__input nodrag nowheel"
          data-testid="role-node-input"
          value={inputDraft}
          placeholder={role.inputHint.trim().length > 0 ? role.inputHint : t('roleNode.inputHint')}
          onPointerDownCapture={event => {
            event.stopPropagation()
          }}
          onClick={event => {
            event.stopPropagation()
          }}
          onBlur={commitInput}
          onChange={event => {
            setInputDraft(event.target.value)
          }}
        />
      </label>

      {isDefinitionMissing ? (
        <div
          className="role-node__notice role-node__notice--deleted"
          data-testid="role-node-deleted"
        >
          <WarningIcon className="role-node__notice-icon" aria-hidden="true" />
          <span className="role-node__notice-text">{t('roleNode.deletedMessage')}</span>
          {onRestoreDefinition ? (
            <Button
              variant="secondary"
              size="sm"
              className="nodrag"
              data-testid="role-node-restore"
              onClick={event => {
                event.stopPropagation()
                onRestoreDefinition()
              }}
            >
              {t('roleNode.restoreDefinition')}
            </Button>
          ) : null}
        </div>
      ) : isLatestAgentOpen && latestRun?.agentNodeId && onLocateAgent ? (
        <div className="role-node__notice" data-testid="role-node-previous-run">
          <span className="role-node__notice-text">{t('roleNode.previousRunOpen')}</span>
          <Button
            variant="ghost"
            size="sm"
            className="nodrag"
            data-testid="role-node-locate-agent"
            onClick={event => {
              event.stopPropagation()
              onLocateAgent(latestRun.agentNodeId!)
            }}
          >
            {t('roleNode.locateAgent')}
          </Button>
        </div>
      ) : null}

      {lastError && !isDefinitionMissing ? (
        <div className="role-node__error">{lastError}</div>
      ) : null}

      <RoleNodeRunFooter
        runHistory={role.runHistory}
        liveAgentNodeIds={liveAgentNodeIds}
        isLaunching={isLaunching}
        disabled={isDefinitionMissing}
        onRun={run}
        onLocateAgent={agentNodeId => onLocateAgent?.(agentNodeId)}
        formatProvider={provider => AGENT_PROVIDER_LABEL[provider]}
      />

      <NodeResizeHandles
        classNamePrefix="role-node"
        testIdPrefix="role-node-resize"
        handleResizePointerDown={handleResizePointerDown}
      />
    </div>
  )
}
