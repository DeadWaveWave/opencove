import {
  hasTerminalLinkControlCharacters,
  prepareTerminalLinkPath,
} from '../../domain/links/terminalLinkPath'
import type {
  TerminalLinkFileReference,
  TerminalLinkSourceContext,
  TerminalLinkTargetInput,
  TerminalLinkTargetResolution,
  TerminalResolvedFileTarget,
} from '../../domain/links/terminalLinkTarget'

export type { TerminalLinkSourceContext, TerminalLinkTargetInput, TerminalLinkTargetResolution }
export type { TerminalResolvedFileTarget } from '../../domain/links/terminalLinkTarget'

export type TerminalLinkStatResult =
  // `uri`: the entry as its mount spells it; a program may have printed another spelling.
  | { kind: 'file' | 'directory' | 'unknown'; uri?: string }
  | { reason: 'not_found' | 'forbidden' | 'unavailable' | 'outside_mount' | 'not_approved' }
  | null

export type TerminalLinkStatPort = (
  reference: TerminalLinkFileReference,
) => Promise<TerminalLinkStatResult>

/** Callers own cancellation and activation after filesystem verification. */
export async function resolveTerminalLinkTarget(
  input: TerminalLinkTargetInput,
  source: TerminalLinkSourceContext,
  stat: TerminalLinkStatPort,
): Promise<TerminalLinkTargetResolution> {
  const resolution = await resolveSingleTarget(input, source, stat)
  if (
    input.kind === 'file' &&
    input.fallback &&
    resolution.status === 'unresolved' &&
    resolution.reason === 'not_found'
  ) {
    return {
      ...(await resolveSingleTarget(input.fallback, source, stat)),
      fallback: input.fallback,
    }
  }
  return resolution
}

async function resolveSingleTarget(
  input: TerminalLinkTargetInput,
  source: TerminalLinkSourceContext,
  stat: TerminalLinkStatPort,
): Promise<TerminalLinkTargetResolution> {
  if (input.kind === 'url' && !/^file:/i.test(input.rawTarget)) {
    if (!/^https?:\/\//i.test(input.rawTarget)) {
      return { status: 'unresolved', reason: 'unsupported_scheme' }
    }
    try {
      const url = new URL(input.rawTarget)
      if (
        !url.hostname ||
        input.rawTarget.includes(' ') ||
        hasTerminalLinkControlCharacters(input.rawTarget)
      ) {
        return { status: 'unresolved', reason: 'invalid_target' }
      }
      return { status: 'resolved', target: { kind: 'url', uri: input.rawTarget } }
    } catch {
      return { status: 'unresolved', reason: 'invalid_target' }
    }
  }
  const prepared = prepareTerminalLinkPath(input.rawTarget, source)
  if (prepared.status === 'unresolved') {
    return prepared
  }
  let reference: TerminalLinkFileReference = {
    uri: prepared.uri,
    ...(source.mountId ? { mountId: source.mountId } : {}),
    ...(source.endpointId ? { endpointId: source.endpointId } : {}),
  }
  const isLocalSource = (source.endpointId ?? 'local') === 'local'
  let entry: TerminalLinkStatResult
  try {
    entry = await stat(reference)
    if (
      entry &&
      'reason' in entry &&
      entry.reason === 'outside_mount' &&
      reference.mountId &&
      isLocalSource
    ) {
      reference = { uri: reference.uri, endpointId: 'local' }
      entry = await stat(reference)
    }
  } catch {
    return { status: 'unresolved', reason: 'unavailable' }
  }
  if (!entry) {
    return { status: 'unresolved', reason: 'not_found' }
  }
  if ('reason' in entry) {
    return { status: 'unresolved', reason: entry.reason }
  }
  if (entry.kind === 'unknown') {
    return { status: 'unresolved', reason: 'unsupported_entry' }
  }
  // A window is found again by its URI, so the target takes the mount's spelling and only `path`
  // keeps what was printed.
  const target: TerminalResolvedFileTarget = {
    ...reference,
    uri: entry.uri ?? reference.uri,
    kind: entry.kind,
    path: prepared.path,
  }
  if (isLocalSource && reference.mountId && target.uri !== reference.uri) {
    target.unmountedUri = reference.uri
  }
  for (const key of ['line', 'column', 'lineEnd', 'columnEnd'] as const) {
    const value = input[key]
    if (value !== undefined && Number.isSafeInteger(value) && value > 0) {
      target[key] = value
    }
  }
  return prepared.requiresConfirmation
    ? { status: 'confirmation_required', reason: 'launch_cwd', target }
    : { status: 'resolved', target }
}
