import type { AgentTitlePresentation } from '../utils/agentTitle'
import type { TerminalLinkHostOptions } from './terminalNode/links/TerminalLinkHost'
import type {
  AgentLaunchMode,
  AgentRuntimeStatus,
  NodeFrame,
  Point,
  WorkspaceNodeKind,
} from '../types'
import type { AgentProvider } from '@contexts/settings/domain/agentSettings'
import type { TerminalClientDisplayCalibration } from '@contexts/settings/domain/terminalDisplayCalibration'
import type {
  AgentHookInstallState,
  AgentRecoveryIssue,
  AgentSessionSummary,
  TerminalPtyGeometry,
  TerminalSessionStateSource,
} from '@shared/contracts/dto'
import type { LabelColor } from '@shared/types/labelColor'
import type { TerminalThemeMode } from './terminalNode/theme'

export interface TerminalNodeInteractionOptions {
  normalizeViewport?: boolean
  selectNode?: boolean
  shiftKey?: boolean
}

export interface TerminalNodeProps extends TerminalLinkHostOptions {
  nodeId: string
  sessionId: string
  title: string
  fixedTitlePrefix?: string | null
  /** How an agent window's title reads; derived from the node, see `resolveAgentTitlePresentation`. */
  titlePresentation?: AgentTitlePresentation | null
  kind: WorkspaceNodeKind
  isAgentPresentation?: boolean
  labelColor?: LabelColor | null
  terminalProvider?: AgentProvider | null
  agentLaunchMode?: AgentLaunchMode | null
  agentExecutionDirectory?: string | null
  agentResumeSessionId?: string | null
  agentResumeSessionIdVerified?: boolean
  isLiveSessionReattach?: boolean
  autoFocus?: boolean
  terminalThemeMode?: TerminalThemeMode
  isSelected?: boolean
  isDragging?: boolean
  terminalGeometry?: TerminalPtyGeometry | null
  status: AgentRuntimeStatus | null
  agentStateSource?: TerminalSessionStateSource | null
  agentHookInstallState?: AgentHookInstallState | null
  blockedReason?: import('@shared/contracts/dto/agentRunState').AgentRunSnapshot['blockedReason']
  agentStateDegraded?: boolean
  directoryMismatch?: { executionDirectory: string; expectedDirectory: string } | null
  lastError: string | null
  recoveryIssue?: AgentRecoveryIssue | null
  position?: Point
  getPosition?: () => Point
  width: number
  height: number
  terminalFontSize: number
  terminalFontFamily: string | null
  terminalDisplayCalibration: TerminalClientDisplayCalibration | null
  /** Terminal text sits on the window's reading plate; changing it recreates xterm. */
  terminalTransparentBackground?: boolean
  scrollback: string | null
  onClose: () => void
  onCopyLastMessage?: () => Promise<void>
  onReloadSession?: () => Promise<void>
  /** Opens a new session of this window's agent in a window beside it. */
  onStartNewSession?: () => Promise<void>
  approvalFolder?: string | null
  onApproveFolder?: () => Promise<void>
  onRetryPreparation?: () => Promise<void>
  onListSessions?: (limit?: number) => Promise<AgentSessionSummary[]>
  onSwitchSession?: (summary: AgentSessionSummary) => Promise<void>
  onResize: (frame: NodeFrame) => void
  onScrollbackChange?: (scrollback: string) => void
  onTitleCommit?: (title: string) => void
  onCommandRun?: (command: string, startedAtMs: number) => void
  onAgentOverlayExit?: () => void
  onInteractionStart?: (options?: TerminalNodeInteractionOptions) => void
}
