import { TerminalLinkHost, type TerminalLinkHostOptions } from './links/TerminalLinkHost'
import React, { useId, useState, type JSX } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { classNames } from '@app/renderer/components/ui/classNames'
import type { AgentProvider } from '@contexts/settings/domain/agentSettings'
import { Handle, Position } from '@xyflow/react'
import type {
  AgentHookInstallState,
  AgentRecoveryIssue,
  AgentSessionSummary,
  TerminalSessionStateSource,
} from '@shared/contracts/dto'
import { TerminalNodeHeader } from './TerminalNodeHeader'
import type { AgentTitlePresentation } from '../../utils/agentTitle'
import { TerminalNodeAgentEndedBar } from './TerminalNodeAgentLifecycle'
import { TerminalNodeSessionSwitchToast } from './TerminalNodeSessionSwitchToast'
import type { AgentSessionSwitchedEvent } from './TerminalNodeAgentSessionActions'
import { WindowPlate } from '../shared/WindowPlate'
import { TerminalNodeFindBar } from './TerminalNodeFindBar'
import { TerminalNodeNotices } from './TerminalNodeNotices'
import { NodeResizeHandles } from '../shared/NodeResizeHandles'
import { isWindowTitleGesture } from '../shared/windowTitleGesture'
import { resolveTerminalNodeInteraction } from './interaction'
import { shouldStopWheelPropagation } from './wheel'
import { hostsRunningAgent } from '@contexts/workspace/domain/workspaceNodeRuntimeStatus'
import type { AgentRuntimeStatus, WorkspaceNodeKind } from '../../types'
import type { LabelColor } from '@shared/types/labelColor'
import type { TerminalNodeInteractionOptions } from '../TerminalNode.types'
import type { ResizeEdges } from '../../utils/nodeFrameResize'

interface TerminalNodeFrameProps {
  linkOptions?: TerminalLinkHostOptions
  /**
   * Floats over the top edge of the body without taking layout space: a notice here must never
   * change the size of the box the terminal fits into.
   */
  overlay?: React.ReactNode
  title: string
  fixedTitlePrefix?: string | null
  titlePresentation?: AgentTitlePresentation | null
  kind: WorkspaceNodeKind
  agentProvider?: AgentProvider | null
  labelColor?: LabelColor | null
  agentExecutionDirectory?: string | null
  agentResumeSessionId?: string | null
  agentResumeSessionIdVerified?: boolean
  isSelected: boolean
  isDragging: boolean
  status: AgentRuntimeStatus | null
  agentStateSource: TerminalSessionStateSource | null
  agentHookInstallState: AgentHookInstallState | null
  blockedReason?: import('@shared/contracts/dto/agentRunState').AgentRunSnapshot['blockedReason']
  agentStateDegraded: boolean
  directoryMismatch?: { executionDirectory: string; expectedDirectory: string } | null
  lastError: string | null
  recoveryIssue?: AgentRecoveryIssue | null
  sessionId: string
  isTerminalHydrated: boolean
  transparentBackground?: boolean
  /** Test-only text mirror of the terminal; `null` renders no mirror element at all. */
  transcriptRef: React.Ref<HTMLDivElement>
  sizeStyle: React.CSSProperties
  containerRef: React.RefObject<HTMLDivElement | null>
  handleTerminalBodyPointerDownCapture: (event: React.PointerEvent<HTMLDivElement>) => void
  handleTerminalBodyPointerMoveCapture: (event: React.PointerEvent<HTMLDivElement>) => void
  handleTerminalBodyPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void
  consumeIgnoredTerminalBodyClick: (target: EventTarget | null) => boolean
  onInteractionStart?: (options?: TerminalNodeInteractionOptions) => void
  onTitleCommit?: (title: string) => void
  onClose: () => void
  onCopyLastMessage?: () => Promise<void>
  onReloadSession?: () => Promise<void>
  onStartNewSession?: () => Promise<void>
  /** Approves the folder the window starts in (the human-only approval); offered with `approved_path_required`. */
  /** The folder `onApproveFolder` approves; named in the message. */
  approvalFolder?: string | null
  onApproveFolder?: () => Promise<void>
  /** Prepares the window again; offered with `approved_path_required`. */
  onRetryPreparation?: () => Promise<void>
  onListSessions?: (limit?: number) => Promise<AgentSessionSummary[]>
  onSwitchSession?: (summary: AgentSessionSummary) => Promise<void>
  find: {
    isOpen: boolean
    query: string
    resultIndex: number
    resultCount: number
    caseSensitive: boolean
    useRegex: boolean
  }
  onFindQueryChange: (query: string) => void
  onFindNext: () => void
  onFindPrevious: () => void
  onFindClose: () => void
  onFindToggleCaseSensitive: () => void
  onFindToggleUseRegex: () => void
  handleResizePointerDown: (edges: ResizeEdges) => (event: React.PointerEvent<HTMLElement>) => void
}

export function TerminalNodeFrame({
  linkOptions,
  overlay,
  title,
  fixedTitlePrefix,
  titlePresentation = null,
  kind,
  agentProvider,
  labelColor,
  agentExecutionDirectory,
  agentResumeSessionId,
  agentResumeSessionIdVerified = false,
  isSelected,
  isDragging,
  status,
  agentStateSource,
  agentHookInstallState,
  blockedReason,
  agentStateDegraded,
  directoryMismatch,
  lastError,
  recoveryIssue = null,
  sessionId,
  isTerminalHydrated,
  transparentBackground = false,
  transcriptRef,
  sizeStyle,
  containerRef,
  handleTerminalBodyPointerDownCapture,
  handleTerminalBodyPointerMoveCapture,
  handleTerminalBodyPointerUp,
  consumeIgnoredTerminalBodyClick,
  onInteractionStart,
  onTitleCommit,
  onClose,
  onCopyLastMessage,
  onReloadSession,
  onStartNewSession,
  approvalFolder = null,
  onApproveFolder,
  onRetryPreparation,
  onListSessions,
  onSwitchSession,
  find,
  onFindQueryChange,
  onFindNext,
  onFindPrevious,
  onFindClose,
  onFindToggleCaseSensitive,
  onFindToggleUseRegex,
  handleResizePointerDown,
}: TerminalNodeFrameProps): JSX.Element {
  const { t } = useTranslation()
  const isAgentNode = kind === 'agent'
  const isRecoveringAgentOutput =
    isAgentNode &&
    sessionId.trim().length > 0 &&
    !isTerminalHydrated &&
    !lastError &&
    !recoveryIssue
  const hasTargetHandle = kind === 'agent'
  const hasSourceHandle = kind === 'task'
  const hasSelectedDragSurface = isSelected || isDragging
  const terminalElementId = useId()
  const isAgentSessionEnded =
    isAgentNode && (status === 'exited' || status === 'stopped') && !lastError && !recoveryIssue
  // Continue resumes the ended session; without a verified session to resume, a reload would
  // start a new one over this transcript, so only a new session beside it is offered then.
  const continueEndedSession =
    isAgentSessionEnded && agentResumeSessionIdVerified ? onReloadSession : undefined
  const newSessionAfterEnd = isAgentSessionEnded ? onStartNewSession : undefined
  const [lastSwitch, setLastSwitch] = useState<(AgentSessionSwitchedEvent & { id: number }) | null>(
    null,
  )

  return (
    <div
      data-cove-part="window"
      data-cove-kind={kind}
      className={classNames(
        'terminal-node nowheel',
        // A class, not only `data-cove-kind`: the terminal colour probe copies classes.
        isAgentNode && 'terminal-node--agent',
        hasSelectedDragSurface && 'terminal-node--selected-surface',
      )}
      data-cove-terminal-background={transparentBackground ? 'transparent' : 'opaque'}
      data-agent-state-source={agentStateSource ?? undefined}
      data-agent-hook-install-state={agentHookInstallState ?? undefined}
      style={sizeStyle}
      onPointerDownCapture={handleTerminalBodyPointerDownCapture}
      onPointerMoveCapture={handleTerminalBodyPointerMoveCapture}
      onPointerUp={handleTerminalBodyPointerUp}
      onClickCapture={event => {
        if (event.button !== 0) {
          return
        }

        // The geometry notice owns its clicks: it neither releases terminal focus nor selects the
        // node. Find shares its overlay stack but keeps the frame's click handling.
        if (
          event.target instanceof Element &&
          event.target.closest('.terminal-node__geometry-feedback')
        ) {
          return
        }

        if (
          event.target instanceof Element &&
          !event.target.closest('.terminal-node__terminal') &&
          document.activeElement instanceof HTMLElement &&
          document.activeElement.closest('[data-cove-focus-scope=terminal]')
        ) {
          // Clicking terminal chrome (header/badges/close) should release terminal focus so that
          // workspace-level shortcuts work deterministically (especially in E2E where terminals
          // auto-focus on mount).
          document.activeElement.blur()
        }

        if (
          event.detail === 2 &&
          event.target instanceof Element &&
          event.target.closest('.terminal-node__header') &&
          !event.target.closest('.nodrag')
        ) {
          return
        }

        // The title owns its clicks: one renames, one ending a grab does nothing.
        if (isWindowTitleGesture(event.target)) {
          return
        }

        if (consumeIgnoredTerminalBodyClick(event.target)) {
          event.stopPropagation()
          return
        }

        if (event.target instanceof Element && event.target.closest('.nodrag')) {
          return
        }

        const interaction = resolveTerminalNodeInteraction(event.target)
        if (!interaction) {
          return
        }

        event.stopPropagation()
        onInteractionStart?.({
          normalizeViewport: interaction.normalizeViewport,
          selectNode: interaction.selectNode || event.shiftKey,
          shiftKey: event.shiftKey,
        })
      }}
      onWheel={event => {
        if (shouldStopWheelPropagation(event.currentTarget)) {
          event.stopPropagation()
        }
      }}
    >
      {hasTargetHandle ? (
        <Handle type="target" position={Position.Left} className="workspace-node-handle" />
      ) : null}
      {hasSourceHandle ? (
        <Handle type="source" position={Position.Right} className="workspace-node-handle" />
      ) : null}

      <TerminalNodeHeader
        title={title}
        fixedTitlePrefix={fixedTitlePrefix}
        titlePresentation={titlePresentation}
        kind={kind}
        agentProvider={agentProvider}
        status={status}
        blockedReason={blockedReason}
        agentStateDegraded={agentStateDegraded}
        labelColor={labelColor ?? null}
        agentExecutionDirectory={agentExecutionDirectory}
        agentResumeSessionId={agentResumeSessionId}
        agentResumeSessionIdVerified={agentResumeSessionIdVerified}
        directoryMismatch={directoryMismatch}
        onHeaderPointerDownCapture={event => {
          if (event.button !== 0 || event.shiftKey || isSelected) {
            return
          }

          if (!(event.target instanceof Element) || event.target.closest('.nodrag')) {
            return
          }

          onInteractionStart?.({
            normalizeViewport: false,
            selectNode: true,
            shiftKey: false,
          })
        }}
        onTitleCommit={onTitleCommit}
        onClose={onClose}
        onCopyLastMessage={onCopyLastMessage}
        onReloadSession={onReloadSession}
        onListSessions={onListSessions}
        onSwitchSession={onSwitchSession}
        onSessionSwitched={event =>
          setLastSwitch(previous => ({ ...event, id: (previous?.id ?? 0) + 1 }))
        }
      />

      <WindowPlate />
      <div
        className="terminal-node__body"
        data-cove-part="window-body"
        data-cove-terminal-background={transparentBackground ? 'transparent' : 'opaque'}
      >
        {/* Before the terminal in the DOM, so Tab reaches a notice button first; z-index keeps it above. */}
        <div className="terminal-node__overlay-layer">
          <div className="terminal-node__notices">
            <TerminalNodeNotices
              isAgentNode={isAgentNode}
              t={t}
              sessionId={sessionId}
              isAgentRunning={hostsRunningAgent({ kind, sessionId, status })}
              lastError={lastError}
              recoveryIssue={recoveryIssue}
              approvalFolder={approvalFolder}
              onReloadSession={onReloadSession}
              onApproveFolder={onApproveFolder}
              onRetryPreparation={onRetryPreparation}
            >
              {overlay}
            </TerminalNodeNotices>
            {/* In the stack, not over the transcript's end: the shell below stays usable. */}
            {continueEndedSession || newSessionAfterEnd ? (
              <TerminalNodeAgentEndedBar
                onContinue={continueEndedSession}
                onNewSession={newSessionAfterEnd}
              />
            ) : null}
          </div>
          {lastSwitch && onSwitchSession ? (
            <TerminalNodeSessionSwitchToast
              // A new toast for every switch: a retry that works after one that failed must not
              // inherit the failure the first toast showed.
              key={lastSwitch.id}
              event={lastSwitch}
              onUndo={onSwitchSession}
              onDismiss={() => setLastSwitch(null)}
            />
          ) : null}
          <TerminalNodeFindBar
            isOpen={find.isOpen}
            query={find.query}
            resultIndex={find.resultIndex}
            resultCount={find.resultCount}
            caseSensitive={find.caseSensitive}
            useRegex={find.useRegex}
            terminalElementId={terminalElementId}
            onQueryChange={onFindQueryChange}
            onFindNext={onFindNext}
            onFindPrevious={onFindPrevious}
            onClose={onFindClose}
            onToggleCaseSensitive={onFindToggleCaseSensitive}
            onToggleUseRegex={onFindToggleUseRegex}
          />
        </div>

        <div
          id={terminalElementId}
          ref={containerRef}
          data-cove-part="window"
          data-cove-kind={kind}
          className={`terminal-node__terminal nodrag ${isTerminalHydrated ? '' : 'terminal-node__terminal--hydrating'}`.trim()}
          data-cove-focus-scope="terminal"
          aria-busy={sessionId.trim().length > 0 && isTerminalHydrated ? 'false' : 'true'}
        />

        <TerminalLinkHost
          containerRef={containerRef}
          sessionId={sessionId}
          options={linkOptions ?? {}}
        />
        {isRecoveringAgentOutput ? (
          <div className="terminal-node__recovering" role="status">
            <span className="terminal-node__recovering-dot" aria-hidden="true" />
            <span>{t('terminalNode.recoveringAgentSession')}</span>
          </div>
        ) : null}
      </div>
      {transcriptRef ? (
        <div ref={transcriptRef} className="terminal-node__transcript" aria-hidden="true" />
      ) : null}

      <NodeResizeHandles
        classNamePrefix="terminal-node"
        testIdPrefix="terminal-resizer"
        handleResizePointerDown={handleResizePointerDown}
      />
    </div>
  )
}
