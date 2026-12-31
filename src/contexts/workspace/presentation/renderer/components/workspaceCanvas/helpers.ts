import type { Node, ReactFlowInstance } from '@xyflow/react'
import { translate, type TranslateFn } from '@app/renderer/i18n'
import { AGENT_PROVIDER_LABEL, type AgentProvider } from '@contexts/settings/domain/agentSettings'
import { resolveSpaceDirectory } from '@contexts/space/application'
import { useAppState } from '@app/renderer/appStatePort/appStatePort'
import {
  formatAppErrorMessage,
  isAppErrorDescriptor,
  OpenCoveAppError,
} from '@shared/errors/appError'
import { unansweredRequestMessageKey } from '@shared/errors/unansweredRequestMessage'
import {
  outsideMountMessageKey,
  type OutsideMountMessageKey,
} from '@shared/errors/terminalSpawnError'
import type { CanvasDirectories } from '../../store/useProjectMountsStore'
import type { Point, Size, TaskPriority, TerminalNodeData, WorkspaceSpaceState } from '../../types'
import { providerTitlePrefix } from '../../utils/agentTitle'
import { TASK_PRIORITIES } from './constants'
import { isOtherDirectory, resolveWindowDirectories } from './windowDirectory'
import type { TrackpadGestureAction, TrackpadGestureTarget } from './types'

function isTestEnvironment(): boolean {
  return typeof window !== 'undefined' && window.opencoveApi?.meta?.isTest === true
}

export function resolveWorkspaceCanvasAnimationDuration(duration: number): number {
  // E2E runs in Electron where rAF can be throttled when the window is occluded on CI.
  // Keeping animations instantaneous in tests reduces reliance on frame scheduling.
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    return 0
  }
  const testAnimationEnabled =
    typeof document !== 'undefined' &&
    document.documentElement.dataset.opencoveTestViewportAnimation === 'true'
  return isTestEnvironment() && !testAnimationEnabled ? 0 : duration
}

/** React Flow owns motion; navigation only selects its interpolation and timing. */
export function resolveWorkspaceCanvasViewportAnimation(duration: number): {
  duration: number
  interpolate: 'smooth' | 'linear'
} {
  return {
    duration: resolveWorkspaceCanvasAnimationDuration(duration),
    interpolate:
      useAppState.getState().agentSettings.viewportTransition === 'slide' ? 'linear' : 'smooth',
  }
}

export function focusNodeInViewport(
  reactFlow: Pick<ReactFlowInstance<Node<TerminalNodeData>>, 'setViewport' | 'setCenter'>,
  node: Pick<Node<TerminalNodeData>, 'position' | 'data'>,
  options: { duration?: number; zoom?: number; useVisibleCanvasCenter?: boolean } = {},
): void {
  const requestedZoom = options.zoom ?? 1
  const zoom = Number.isFinite(requestedZoom) && requestedZoom > 0 ? requestedZoom : 1
  const center = resolveNodeCenter(node)
  const animation = resolveWorkspaceCanvasViewportAnimation(options.duration ?? 120)

  if (typeof document !== 'undefined') {
    const flowElement = document.querySelector('.workspace-canvas .react-flow')
    if (flowElement instanceof HTMLElement) {
      const flowRect = flowElement.getBoundingClientRect()
      if (flowRect.width > 0 && flowRect.height > 0) {
        // Always exclude the header (canvas lives below it). Optionally exclude the primary sidebar.
        const desiredClientCenter = resolveWorkspaceContentCenterClientPx({
          subtractSidebar:
            (options.useVisibleCanvasCenter ?? shouldUseVisibleCanvasCenterFromAgentSettings()) ===
            true,
        })

        if (desiredClientCenter) {
          // ReactFlow viewport translation is relative to the wrapper's top-left in pixels.
          const desiredInWrapper = {
            x: desiredClientCenter.x - flowRect.left,
            y: desiredClientCenter.y - flowRect.top,
          }

          const nextViewport = {
            x: desiredInWrapper.x - center.x * zoom,
            y: desiredInWrapper.y - center.y * zoom,
            zoom,
          }

          reactFlow.setViewport(nextViewport, animation)
          return
        }
      }
    }
  }

  reactFlow.setCenter(center.x, center.y, {
    ...animation,
    zoom,
  })
}

export function centerFlowPositionInViewportPreservingZoom(
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>>,
  position: Point,
  options: { duration?: number } = {},
): void {
  const viewport = reactFlow.getViewport()
  const zoom = Number.isFinite(viewport.zoom) && viewport.zoom > 0 ? viewport.zoom : 1

  reactFlow.setCenter(position.x, position.y, {
    ...resolveWorkspaceCanvasViewportAnimation(options.duration ?? 180),
    zoom,
  })
}

function shouldUseVisibleCanvasCenterFromAgentSettings(): boolean {
  // Workspace canvas rendering already depends on the app store (task windows, etc.)
  // so reading the setting here avoids threading it through large call sites.
  return useAppState.getState().agentSettings.focusNodeUseVisibleCanvasCenter === true
}

function resolveNodeCenter(node: Pick<Node<TerminalNodeData>, 'position' | 'data'>): {
  x: number
  y: number
} {
  return {
    x: node.position.x + node.data.width / 2,
    y: node.position.y + node.data.height / 2,
  }
}

function resolveWorkspaceContentCenterClientPx(options: {
  subtractSidebar: boolean
}): { x: number; y: number } | null {
  if (typeof document === 'undefined') {
    return null
  }

  const clipRect = resolveWorkspaceContentBounds(options)
  if (!clipRect) {
    return null
  }

  const x = clipRect.left + clipRect.width / 2
  const y = clipRect.top + clipRect.height / 2
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null
  }

  return { x, y }
}

function resolveWorkspaceContentBounds(options: { subtractSidebar: boolean }): {
  left: number
  top: number
  width: number
  height: number
} | null {
  if (typeof document === 'undefined') {
    return null
  }

  if (typeof window === 'undefined') {
    return null
  }

  // Base bounds: visible app viewport. We then subtract known occluders (header/sidebar).
  // This intentionally does not rely on CSS grid placement, which can vary by platform.
  let clipRect = {
    left: 0,
    top: 0,
    width: window.innerWidth,
    height: window.innerHeight,
  }

  const appHeader = document.querySelector('.app-header')
  if (appHeader instanceof HTMLElement) {
    const headerRect = appHeader.getBoundingClientRect()
    const bottom = clipRect.top + clipRect.height
    const headerBottom = headerRect.top + headerRect.height
    if (Number.isFinite(headerBottom) && headerBottom > clipRect.top) {
      clipRect = {
        ...clipRect,
        top: headerBottom,
        height: bottom - headerBottom,
      }
    }
  }

  if (options.subtractSidebar) {
    const workspaceSidebar = document.querySelector('.workspace-sidebar')
    if (workspaceSidebar instanceof HTMLElement) {
      const sidebarRect = workspaceSidebar.getBoundingClientRect()
      const right = clipRect.left + clipRect.width
      const sidebarRight = sidebarRect.left + sidebarRect.width
      if (Number.isFinite(sidebarRight) && sidebarRight > clipRect.left) {
        clipRect = {
          ...clipRect,
          left: sidebarRight,
          width: right - sidebarRight,
        }
      }
    }
  }

  if (
    !Number.isFinite(clipRect.left) ||
    !Number.isFinite(clipRect.top) ||
    !Number.isFinite(clipRect.width) ||
    !Number.isFinite(clipRect.height)
  ) {
    return null
  }

  if (clipRect.width <= 0 || clipRect.height <= 0) {
    return null
  }

  return clipRect
}

export function resolveNodePlacementAnchorFromViewportCenter(center: Point, size: Size): Point {
  return {
    x: center.x - size.width / 2,
    y: center.y - size.height / 2,
  }
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function resolveWheelAction(ctrlKey: boolean): TrackpadGestureAction {
  return ctrlKey ? 'pinch' : 'pan'
}

export function resolveWheelTarget(target: EventTarget | null): TrackpadGestureTarget {
  if (target instanceof Element && target.closest('.react-flow__node')) {
    return 'node'
  }

  return 'canvas'
}

export function normalizeTaskTagSelection(selection: string[], availableTags: string[]): string[] {
  const normalized: string[] = []

  for (const tag of selection) {
    const value = tag.trim()
    if (value.length === 0 || normalized.includes(value)) {
      continue
    }

    if (availableTags.includes(value)) {
      normalized.push(value)
    }
  }

  return normalized
}

export function normalizeTaskTagOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return []
  }

  const normalized: string[] = []
  for (const tag of raw) {
    if (typeof tag !== 'string') {
      continue
    }

    const value = tag.trim()
    if (value.length === 0 || normalized.includes(value)) {
      continue
    }

    normalized.push(value)
  }

  return normalized
}

export function normalizeTaskPriority(value: unknown): TaskPriority {
  if (typeof value !== 'string') {
    return 'medium'
  }

  const normalized = value.trim().toLowerCase()
  return TASK_PRIORITIES.includes(normalized as TaskPriority)
    ? (normalized as TaskPriority)
    : 'medium'
}

export function isAgentWorking(status: TerminalNodeData['status']): boolean {
  return status === 'running' || status === 'restoring'
}

export function isAgentActive(status: TerminalNodeData['status']): boolean {
  return status === 'running' || status === 'standby' || status === 'restoring'
}

/**
 * Why the windows cannot go to a Space, or to the root canvas (`null`), as the message to show. The
 * Space may not exist yet: only its directory counts.
 */
export function validateSpaceTransfer(
  nodeIds: string[],
  nodes: Array<Node<TerminalNodeData>>,
  targetSpace: Pick<WorkspaceSpaceState, 'directoryPath'> | null,
  canvasDirectories: CanvasDirectories,
  t: TranslateFn,
  options?: {
    allowDirectoryMismatch?: boolean
    /** A window that runs where the root canvas starts its windows, or did, may go there too. */
    allowRootDirectory?: boolean
  },
): string | null {
  if (nodeIds.length === 0) {
    return null
  }

  const nodeById = new Map(nodes.map(node => [node.id, node]))
  const allowedDirectories = [
    resolveSpaceDirectory(targetSpace, canvasDirectories.root),
    ...(options?.allowRootDirectory === true
      ? [canvasDirectories.root, canvasDirectories.unrecorded]
      : []),
  ]
  const allowDirectoryMismatch = options?.allowDirectoryMismatch === true

  for (const nodeId of nodeIds) {
    const node = nodeById.get(nodeId)
    if (!node) {
      continue
    }

    const directories = resolveWindowDirectories(node.data, canvasDirectories.unrecorded)
    if (directories) {
      if (
        !allowDirectoryMismatch &&
        allowedDirectories.every(directory => isOtherDirectory(directories.execution, directory))
      ) {
        return t(
          node.data.kind === 'agent'
            ? 'messages.agentSpaceDirectoryMismatch'
            : 'messages.terminalSpaceDirectoryMismatch',
        )
      }

      continue
    }

    if (node.data.kind !== 'task' || !node.data.task) {
      continue
    }

    const linkedAgentNode = node.data.task.linkedAgentNodeId
      ? nodeById.get(node.data.task.linkedAgentNodeId)
      : null
    const hasActiveLinkedAgent =
      linkedAgentNode?.data.kind === 'agent' && isAgentActive(linkedAgentNode.data.status)

    if (node.data.task.status === 'doing' || hasActiveLinkedAgent) {
      return t('messages.taskSpaceMoveBlocked')
    }
  }

  return null
}

/**
 * A launch location that was not found: the refusal of a folder its location does not hold is its own
 * sentence, anything else is a failure to load the mounts.
 */
export function toMountBindingFailureMessage(
  error: unknown,
  t: (
    key: OutsideMountMessageKey | 'messages.mountListFailed',
    options?: { message: string },
  ) => string,
): string {
  const refusal = outsideMountMessageKey(error)
  return refusal ? t(refusal) : t('messages.mountListFailed', { message: toErrorMessage(error) })
}

export function toErrorMessage(error: unknown): string {
  const unansweredKey = unansweredRequestMessageKey(error)
  if (unansweredKey) {
    return translate(unansweredKey)
  }
  if (error instanceof OpenCoveAppError || isAppErrorDescriptor(error)) {
    const outsideMountKey = outsideMountMessageKey(error)
    if (outsideMountKey) {
      return translate(outsideMountKey)
    }
    if (error.code === 'agent.managed_launch_commit_failed') {
      return translate('messages.managedAgentLaunchUncertain')
    }
    if (error.code === 'agent.managed_launch_rejected') {
      const details = error.details as { reason?: string } | undefined
      return translate(
        details?.reason === 'resumeBindingDrainExpired'
          ? 'messages.managedAgentClearSaveUnconfirmed'
          : details?.reason === 'workerUpgradeRequired'
            ? 'messages.managedAgentWorkerUpgradeRequired'
            : details?.reason === 'clientUpgradeRequired'
              ? 'messages.managedAgentClientUpgradeRequired'
              : details?.reason === 'writesDisabled'
                ? 'messages.managedAgentWritesDisabled'
                : details?.reason === 'resumeUnavailable'
                  ? 'messages.managedAgentResumeUnavailable'
                  : 'messages.managedAgentChanged',
      )
    }
  }
  if (
    (error instanceof OpenCoveAppError || isAppErrorDescriptor(error)) &&
    error.code === 'persistence.owned_node_identity_conflict'
  ) {
    return translate('messages.managedAgentChanged')
  }
  if (error instanceof OpenCoveAppError) {
    if (error.code === 'terminal.runtime_not_ready') {
      return translate('common.terminalRuntimeNotReady')
    }

    return formatAppErrorMessage(error)
  }

  if (isAppErrorDescriptor(error)) {
    if (error.code === 'terminal.runtime_not_ready') {
      return translate('common.terminalRuntimeNotReady')
    }

    return formatAppErrorMessage(error)
  }

  if (error instanceof Error && error.message) {
    return error.message
  }

  if (typeof error === 'string' && error.length > 0) {
    return error
  }

  return translate('common.unknownError')
}

export function providerLabel(provider: AgentProvider): string {
  return AGENT_PROVIDER_LABEL[provider]
}

export function normalizeDirectoryPath(workspacePath: string, customDirectory: string): string {
  const trimmed = customDirectory.trim()
  if (trimmed.length === 0) {
    return ''
  }

  if (/^([a-zA-Z]:[\\/]|\/)/.test(trimmed)) {
    return trimmed
  }

  const base = workspacePath.replace(/[\\/]+$/, '')
  const normalizedCustom = trimmed.replace(/^[./\\]+/, '')
  return `${base}/${normalizedCustom}`
}

export function toSuggestedWorktreePath(workspacePath: string, provider: AgentProvider): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return `${workspacePath}/.opencove/worktrees/${providerTitlePrefix(provider)}-${stamp}`
}

export function sanitizeSpaces(nextSpaces: WorkspaceSpaceState[]): WorkspaceSpaceState[] {
  return nextSpaces.map(space => ({
    ...space,
    nodeIds: [...new Set(space.nodeIds)],
  }))
}
