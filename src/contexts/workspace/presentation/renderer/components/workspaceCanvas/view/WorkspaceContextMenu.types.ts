import type { RoleTemplateId } from '../roleTemplates'
import type {
  AgentExecutablePathOverrideByProvider,
  AgentProvider,
  ProjectRoleDefinition,
  QuickCommand,
  QuickPhrase,
} from '@contexts/settings/domain/agentSettings'
import type { KeybindingOverrides } from '@contexts/settings/domain/keybindings'
import type { NodeLabelColorOverride } from '@shared/types/labelColor'
import type { WorkspaceSpaceState } from '../../../types'
import type { ContextMenuState } from '../types'
import type { WorkspaceArrangeStyle } from '../../../utils/workspaceArrange'

export type OpenSubmenu =
  | 'arrangeBy'
  | 'agent-providers'
  | 'label-color'
  | 'project-roles'
  | 'quick-menu'
  | null

export interface WorkspaceContextMenuProps {
  contextMenu: ContextMenuState | null
  closeContextMenu: () => void
  createTerminalNode: () => Promise<void>
  createNoteNodeFromContextMenu: () => void
  createWebsiteNodeFromContextMenu: () => void
  createPluginNodeFromContextMenu: (pluginId: string) => void
  websiteWindowsEnabled: boolean
  createTaskFromContextMenu: () => void
  openRoleCreator: () => void
  openAgentLauncher: () => void
  defaultAgentProvider: AgentProvider
  agentProviderOrder: AgentProvider[]
  agentExecutablePathOverrideByProvider: AgentExecutablePathOverrideByProvider<AgentProvider>
  openAgentLauncherForProvider: (provider: AgentProvider) => void
  projectRoles: ProjectRoleDefinition[]
  runProjectRoleFromContextMenu: (roleId: string) => void
  openRoleEditor: (roleId: string) => void
  deleteProjectRole: (roleId: string) => void
  createRoleFromTemplate: (templateId: RoleTemplateId) => void
  quickCommands: QuickCommand[]
  quickPhrases: QuickPhrase[]
  runQuickCommand: (command: QuickCommand) => Promise<void>
  insertQuickPhrase: (phrase: QuickPhrase) => void
  openQuickMenuSettings: () => void
  keybindings: KeybindingOverrides
  spaces: WorkspaceSpaceState[]
  magneticSnappingEnabled: boolean
  onToggleMagneticSnapping: () => void
  arrangePreserveWindowSizes: boolean
  onChangeArrangePreserveWindowSizes: (enabled: boolean) => void
  canArrangeAll: boolean
  canArrangeCanvas: boolean
  arrangeAll: (style?: WorkspaceArrangeStyle) => void
  arrangeCanvas: (style?: WorkspaceArrangeStyle) => void
  arrangeInSpace: (spaceId: string, style?: WorkspaceArrangeStyle) => void
  createSpaceFromSelectedNodes: () => void
  createSpaceFromNodeDirectory: (nodeId: string) => void
  createChildSpaceInParent: (
    parentSpaceId: string,
    options?: { anchor?: { x: number; y: number } | null; nodeIds?: string[] },
  ) => string | null
  createEmptySpaceAtPoint: (point: { x: number; y: number }) => void
  clearNodeSelection: () => void
  canConvertSelectedNoteToTask: boolean
  isConvertSelectedNoteToTaskDisabled: boolean
  convertSelectedNoteToTask: () => void
  setSelectedNodeLabelColorOverride: (labelColorOverride: NodeLabelColorOverride) => void
}
