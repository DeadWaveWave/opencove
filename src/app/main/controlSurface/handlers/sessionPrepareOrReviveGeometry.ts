import type {
  AgentProvider,
  normalizeAgentSettings,
} from '../../../../contexts/settings/domain/agentSettings'
import {
  resolveAgentNodeMinSize,
  resolveNodeInitialTerminalPtyGeometry,
} from '../../../../contexts/workspace/domain'
import type { NormalizedPersistedNode } from './sessionPrepareOrReviveShared'

export type PtyGeometry = { cols: number; rows: number }

export function resolveNodeInitialPtyGeometry(
  node: NormalizedPersistedNode,
  settings: ReturnType<typeof normalizeAgentSettings>,
  _agentProvider?: AgentProvider | null,
): PtyGeometry {
  return resolveNodeInitialTerminalPtyGeometry({
    width: node.width,
    height: node.height,
    terminalGeometry: node.terminalGeometry,
    terminalFontSize: settings.terminalFontSize,
    ...(node.kind === 'agent' ? { minSize: resolveAgentNodeMinSize() } : {}),
  })
}
