import type { ManagedClaudeLifecycleReceipt } from '@shared/contracts/managedClaudeLaunch'
import { useCallback } from 'react'
import type { AgentSessionSummary } from '@shared/contracts/dto'
import {
  appendTaskAgentSessionRecordToHistory,
  createTaskAgentSessionRecord,
} from '../../../utils/agentSessionHistory'
import { isResumeSessionBindingVerified } from '../../../utils/agentResumeBinding'
import { useCanvasDocumentCommands, useReadCanvasDocument } from '../../../store/canvasStoreContext'
import {
  findAgentNode,
  type RelaunchAgentNodeOptions,
  type UnansweredRelaunch,
} from './useAgentNodeLifecycle.support'
import { useCanvasNodeWriter } from './useCanvasNodeWriter'

export function useAgentNodeSessionSwitch({
  relaunchAgentNode,
}: {
  relaunchAgentNode: (
    options: RelaunchAgentNodeOptions,
  ) => Promise<void | ManagedClaudeLifecycleReceipt | UnansweredRelaunch>
}): (nodeId: string, summary: AgentSessionSummary) => Promise<boolean> {
  // Resolves false when the window is still there but does not run `summary`'s session: a relaunch
  // that failed reports its failure on the window. Rejects when it is not known which session runs.
  const readDocument = useReadCanvasDocument()
  const { updateNodes } = useCanvasNodeWriter()
  const { requestPersistFlush } = useCanvasDocumentCommands()

  return useCallback(
    async (nodeId: string, summary: AgentSessionSummary) => {
      const node = findAgentNode(nodeId, readDocument().nodes)
      if (!node) {
        // The window is gone: there is nothing to switch, nor to report.
        return true
      }
      if (summary.provider !== node.data.agent.provider) {
        return false
      }

      const currentResumeSessionId = isResumeSessionBindingVerified(node.data.agent)
        ? node.data.agent.resumeSessionId
        : null
      if (
        currentResumeSessionId === summary.sessionId &&
        node.data.agent.executionDirectory === summary.cwd
      ) {
        return true
      }

      const switchedAt = new Date().toISOString()
      const previousTaskNodeId = currentResumeSessionId ? (node.data.agent.taskId ?? null) : null
      const previousSessionRecord = previousTaskNodeId
        ? createTaskAgentSessionRecord(node, switchedAt)
        : null

      const relaunched = await relaunchAgentNode({
        nodeId,
        mode: 'resume',
        executionDirectory: summary.cwd,
        expectedDirectory: summary.cwd,
        resumeSessionId: summary.sessionId,
        startedAtOverride: summary.startedAt ?? undefined,
      })

      if (relaunched && 'unanswered' in relaunched) {
        requestPersistFlush()
        throw relaunched.unanswered
      }

      const switchedNode = findAgentNode(nodeId, readDocument().nodes)
      const switchCommitted = relaunched
        ? relaunched.binding.tuple.resumeSessionId === summary.sessionId
        : switchedNode !== null &&
          isResumeSessionBindingVerified(switchedNode.data.agent) &&
          switchedNode.data.agent.resumeSessionId === summary.sessionId &&
          switchedNode.data.agent.executionDirectory === summary.cwd
      if (switchCommitted && previousTaskNodeId && previousSessionRecord) {
        updateNodes(
          prevNodes =>
            appendTaskAgentSessionRecordToHistory({
              prevNodes,
              taskNodeId: previousTaskNodeId,
              agentSessionRecord: previousSessionRecord,
              now: switchedAt,
            }),
          { syncLayout: false },
        )
      }
      // The switch flushes once, at its end, whatever the history write did: the switch itself was
      // written by the relaunch, and the history write changes nothing when the task was deleted
      // meanwhile. It is not the flush of one write.
      requestPersistFlush()
      return switchCommitted
    },
    [readDocument, relaunchAgentNode, requestPersistFlush, updateNodes],
  )
}
