import type { WorkspaceState } from '@contexts/workspace/presentation/renderer/types'
import { useViewportSpaceStore } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/viewportSpace'
import { useAgentsNeedingYou } from '../store/useAgentAttentionStore'
import { findActiveWorkspace, useAppStoreSelection } from '../store/appStoreSelectors'
import { useAppStore } from '../store/useAppStore'
import { summarizeAgentActivity, type AgentActivitySummary } from '../utils/agentActivitySummary'
import { isDeepEqual } from '../utils/isDeepEqual'

// The header, the agent island and the sidebar each select the summary; one write is summarized
// once for all of them.
let lastSummary: {
  workspaces: readonly WorkspaceState[]
  needsYou: ReadonlyMap<string, number>
  summary: AgentActivitySummary
} | null = null

export function summarizeAgentActivityOnce(
  workspaces: readonly WorkspaceState[],
  needsYou: ReadonlyMap<string, number>,
): AgentActivitySummary {
  if (lastSummary?.workspaces !== workspaces || lastSummary.needsYou !== needsYou) {
    lastSummary = { workspaces, needsYou, summary: summarizeAgentActivity(workspaces, needsYou) }
  }
  return lastSummary.summary
}

/**
 * Agent activity across every project, compared by value: a write to a document that changes no
 * agent's status, title or place renders nothing.
 */
export function useAgentActivitySummary(): AgentActivitySummary {
  const needsYou = useAgentsNeedingYou()
  return useAppStoreSelection(
    state => summarizeAgentActivityOnce(state.workspaces, needsYou),
    isDeepEqual,
  )
}

/** What the top bar shows: the viewport's Space and agent activity across every project. */
export function useAppHeaderActivity(): {
  activeSpaceName: string | null
  agentActivity: AgentActivitySummary
} {
  const activeWorkspaceId = useAppStore(state => state.activeWorkspaceId)
  const viewportSpaceId = useViewportSpaceStore(state =>
    activeWorkspaceId ? (state.spaceIdByWorkspace[activeWorkspaceId] ?? null) : null,
  )
  const activeSpaceName = useAppStoreSelection(
    state =>
      findActiveWorkspace(state)?.spaces.find(space => space.id === viewportSpaceId)?.name ?? null,
  )
  return { activeSpaceName, agentActivity: useAgentActivitySummary() }
}
