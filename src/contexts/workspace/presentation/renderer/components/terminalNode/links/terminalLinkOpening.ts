import { toAppErrorDescriptor } from '@shared/errors/appError'
import { prepareTerminalLinkPath } from '@contexts/terminal/domain'
import {
  resolveTerminalLinkTarget,
  type TerminalLinkSourceContext,
  type TerminalLinkTargetResolution,
  type TerminalResolvedFileTarget,
} from '@contexts/terminal/application'
import type { TerminalLinkIntent } from './linkHostEvent'
import type { TerminalLinkHostOptions } from './TerminalLinkHost'
import {
  statTerminalLink,
  hasTerminalPathConsent,
  approveTerminalPath,
  canOpenTerminalTargetWithSystem,
  openTerminalTargetWithSystem,
} from '../../../utils/terminalLinkApi'

export function resolvedTerminalLinkIntent(
  intent: TerminalLinkIntent,
  resolution: TerminalLinkTargetResolution,
): TerminalLinkIntent {
  if (!resolution.fallback) {
    return intent
  }
  const { rawTarget, ...selection } = resolution.fallback
  return { ...intent, text: rawTarget, target: { ...selection, path: rawTarget } }
}

export function canApproveTerminalLink(source?: TerminalLinkSourceContext): boolean {
  return !!source && (source.endpointId ?? 'local') === 'local' && hasTerminalPathConsent()
}

export function terminalLinkFileUri(
  intent: TerminalLinkIntent,
  source?: TerminalLinkSourceContext,
): string | null {
  if (intent.target.kind !== 'file' || !source) {
    return null
  }
  const prepared = prepareTerminalLinkPath(intent.target.path, source)
  return prepared.status === 'unresolved' ? null : prepared.uri
}

export async function approveTerminalLink(
  intent: TerminalLinkIntent,
  source: TerminalLinkSourceContext,
  isCurrent: () => boolean,
): Promise<TerminalLinkTargetResolution | { status: 'cancelled' } | null> {
  if (!isCurrent() || !canApproveTerminalLink(source) || intent.target.kind !== 'file') {
    return null
  }
  const prepared = prepareTerminalLinkPath(intent.target.path, source)
  if (prepared.status === 'unresolved') {
    return prepared
  }
  const consent = await approveTerminalPath(prepared.uri)
  if (!isCurrent()) {
    return null
  }
  if (consent.status === 'cancelled') {
    return consent
  }
  const resolution = await resolveTerminalLinkTarget(
    { ...intent.target, rawTarget: intent.target.path },
    source,
    statTerminalLink,
  )
  return isCurrent() ? resolution : null
}

export async function openFileTarget(
  target: TerminalResolvedFileTarget,
  options: TerminalLinkHostOptions,
  hasLocalSystemAccess: boolean,
  preferSystem = false,
): Promise<boolean> {
  if (
    (preferSystem || target.kind === 'directory') &&
    canOpenTerminalTargetWithSystem(target, hasLocalSystemAccess)
  ) {
    return openTerminalTargetWithSystem(target, hasLocalSystemAccess)
  }
  if (preferSystem) {
    return false
  }
  return options.onOpenFileLink?.({ ...target, mountId: target.mountId ?? null }) ?? false
}

export const terminalLinkOpenErrorMessages = {
  not_approved: 'terminalLink.notApproved',
  not_found: 'terminalLink.notFound',
  forbidden: 'terminalLink.forbidden',
  outside_mount: 'terminalLink.outsideMount',
  unavailable: 'terminalLink.unavailable',
  destination: 'terminalLink.noDestination',
  open_failed: 'terminalLink.openFailed',
} as const

export function openError(error: unknown): keyof typeof terminalLinkOpenErrorMessages {
  const descriptor = toAppErrorDescriptor(error)
  if (descriptor.code === 'common.approved_path_required') {
    return 'not_approved'
  }
  const reason = descriptor.params?.reason
  return reason === 'not_found' ||
    reason === 'forbidden' ||
    reason === 'outside_mount' ||
    reason === 'unavailable'
    ? reason
    : 'open_failed'
}
