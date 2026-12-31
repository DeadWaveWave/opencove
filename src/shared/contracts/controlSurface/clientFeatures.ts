import { createAppError } from '../../errors/appError'

export type ControlSurfaceClientFeatures = {
  managedClaudeResumeBindingV1?: true
  /**
   * A terminal spawn may answer with a session that has already ended: the caller reads its output
   * and exit code from the session. Without it the caller gets `terminal.spawn_failed` (#947).
   */
  completedSpawnV1?: true
  /**
   * The bytes of a file arrive as `{ base64: "…" }`. Without it they arrive as an object with one key
   * per byte, about ten times as long (#999).
   */
  fileContentV1?: true
}
export const MANAGED_CLAUDE_CLIENT_FEATURES = { managedClaudeResumeBindingV1: true } as const
export const COMPLETED_SPAWN_CLIENT_FEATURES = { completedSpawnV1: true } as const
export const FILE_CONTENT_CLIENT_FEATURES = { fileContentV1: true } as const

const CLIENT_FEATURES = {
  ...MANAGED_CLAUDE_CLIENT_FEATURES,
  ...COMPLETED_SPAWN_CLIENT_FEATURES,
  ...FILE_CONTENT_CLIENT_FEATURES,
} as const satisfies Required<ControlSurfaceClientFeatures>

export function normalizeClientFeatures(value: unknown): ControlSurfaceClientFeatures | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw createAppError('common.invalid_input')
  }
  // A feature this version does not know is dropped: a newer peer may name it.
  const known = Object.entries(value).filter(([name]) => Object.hasOwn(CLIENT_FEATURES, name))
  if (known.some(([, enabled]) => enabled !== true)) {
    throw createAppError('common.invalid_input')
  }
  return Object.fromEntries(known)
}

/** Lifecycle entry points whose nested invocations need the caller's acknowledgement. */
const managedClaudeLifecycleEntries = new Set([
  'node.create',
  'session.launchAgent',
  'session.launchAgentInMount',
  'session.prepareOrRevive',
  'session.kill',
  'session.stopNode',
])
export function clientFeaturesForOperation(id: string): ControlSurfaceClientFeatures | undefined {
  return managedClaudeLifecycleEntries.has(id) ? MANAGED_CLAUDE_CLIENT_FEATURES : undefined
}
