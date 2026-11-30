import { useCallback } from 'react'
import type { AgentSessionSummary } from '@shared/contracts/dto'
import { useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { findAgentNode } from './useAgentNodeLifecycle.support'

export function useAgentNodeSessionControls() {
  const readDocument = useReadCanvasDocument()

  const listAgentSessionsForNode = useCallback(
    async (nodeId: string, limit = 20): Promise<AgentSessionSummary[]> => {
      const node = findAgentNode(nodeId, readDocument().nodes)
      if (!node) {
        return []
      }

      const cwd = node.data.agent.executionDirectory.trim()
      if (cwd.length === 0) {
        return []
      }

      const result = await window.opencoveApi.agent.listSessions({
        provider: node.data.agent.provider,
        cwd,
        limit,
      })

      return result.sessions
    },
    [readDocument],
  )

  return { listAgentSessionsForNode }
}
