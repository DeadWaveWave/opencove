import type { AgentNameWords } from '@contexts/workspace/presentation/renderer'
import type { LabelColor } from '@shared/types/labelColor'
import type {
  WorkspaceSpaceState,
  WorkspaceState,
} from '@contexts/workspace/presentation/renderer/types'
import { orderRootSpaces } from '@contexts/workspace/domain/workspaceSpacePinning'
import { buildSidebarAgentItems, type SidebarAgentItemModel } from './sidebarAgents'

export const SIDEBAR_UNASSIGNED_SPACE_GROUP_ID = 'project-root'

export interface SidebarSpaceGroupModel {
  id: string
  kind: 'space' | 'project-root'
  name: string
  labelColor: LabelColor | null
  space: WorkspaceSpaceState | null
  agents: SidebarAgentItemModel[]
  sidebarHidden?: boolean
}

export interface SidebarProjectTreeModel {
  workspace: WorkspaceState
  spaceGroups: SidebarSpaceGroupModel[]
  projectRootGroup: SidebarSpaceGroupModel
  agentCount: number
  workingAgentCount: number
  waitingAgentCount: number
}

export function resolveRootSpaceId(
  space: WorkspaceSpaceState,
  spaceById: ReadonlyMap<string, WorkspaceSpaceState>,
): string {
  let current = space
  const visited = new Set<string>([space.id])

  while (current.parentSpaceId) {
    const parent = spaceById.get(current.parentSpaceId) ?? null
    if (!parent || visited.has(parent.id)) {
      return current.id
    }

    current = parent
    visited.add(current.id)
  }

  return current.id
}

/**
 * `needsYou` and `words` as in `buildSidebarAgentItems`: unanswered Agents show as waiting for you,
 * and a session without a name says so.
 */
export function buildSidebarProjectTree(
  workspace: WorkspaceState,
  needsYou?: ReadonlyMap<string, number>,
  words?: AgentNameWords,
): SidebarProjectTreeModel {
  const spaceById = new Map(workspace.spaces.map(space => [space.id, space] as const))
  const rootSpaces = orderRootSpaces(workspace.spaces)
  const spaceGroups = rootSpaces.map<SidebarSpaceGroupModel>(space => ({
    id: space.id,
    kind: 'space',
    name: space.name,
    labelColor: space.labelColor,
    space,
    agents: [],
  }))
  const groupBySpaceId = new Map(spaceGroups.map(group => [group.id, group] as const))
  const projectRootAgents: SidebarAgentItemModel[] = []
  const agentItems = buildSidebarAgentItems(workspace, needsYou, words)

  for (const agentItem of agentItems) {
    const owningSpace = agentItem.owningSpace
    if (!owningSpace) {
      projectRootAgents.push(agentItem)
      continue
    }

    const rootSpaceId = resolveRootSpaceId(owningSpace, spaceById)
    const group = groupBySpaceId.get(rootSpaceId) ?? null
    if (!group) {
      projectRootAgents.push(agentItem)
      continue
    }

    group.agents.push(agentItem)
  }

  const projectRootGroup: SidebarSpaceGroupModel = {
    id: SIDEBAR_UNASSIGNED_SPACE_GROUP_ID,
    kind: 'project-root',
    name: 'Project canvas',
    labelColor: null,
    space: null,
    agents: projectRootAgents,
  }

  return {
    workspace,
    spaceGroups,
    projectRootGroup,
    agentCount: agentItems.length,
    workingAgentCount: agentItems.filter(agent => agent.status === 'working').length,
    waitingAgentCount: agentItems.filter(agent => agent.status === 'waiting').length,
  }
}
