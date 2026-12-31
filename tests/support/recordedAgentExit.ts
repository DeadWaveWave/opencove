import { planAgentSessionExit } from '../../src/contexts/agent/domain'
import type { WorkspaceState } from '../../src/contexts/workspace/presentation/renderer/types'

/** The workspace as a window has it once the Worker has recorded the exit of an agent. */
export function withRecordedAgentExit(
  workspace: WorkspaceState,
  exit: { sessionId: string; exitCode: number; endedAt: string },
): WorkspaceState {
  return {
    ...workspace,
    nodes: workspace.nodes.map(node => {
      const { kind, sessionId, status } = node.data
      const plan = planAgentSessionExit({ kind, sessionId, status }, exit)
      return plan ? { ...node, data: { ...node.data, ...plan } } : node
    }),
  }
}
