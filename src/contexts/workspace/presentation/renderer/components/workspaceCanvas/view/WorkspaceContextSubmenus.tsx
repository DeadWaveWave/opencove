import type { RoleTemplateId } from '../roleTemplates'
import React from 'react'
import type {
  AgentProvider,
  ProjectRoleDefinition,
  QuickCommand,
  QuickPhrase,
} from '@contexts/settings/domain/agentSettings'
import type { NodeLabelColorOverride } from '@shared/types/labelColor'
import type { WorkspaceSpaceState } from '../../../types'
import type {
  WorkspaceArrangeOrder,
  WorkspaceArrangeSpaceFit,
} from '../../../utils/workspaceArrange'
import type { ContextMenuState } from '../types'
import {
  WorkspaceContextArrangeBySubmenu,
  type ArrangeScope,
} from './WorkspaceContextArrangeBySubmenu'
import {
  WorkspaceContextAgentProviderSubmenu,
  WorkspaceContextLabelColorSubmenu,
} from './WorkspaceContextMenuParts'
import type { OpenSubmenu } from './WorkspaceContextMenu.types'
import { WorkspaceContextQuickSubmenu } from './WorkspaceContextQuickSubmenu'
import { WorkspaceContextProjectRolesSubmenu } from './WorkspaceContextRoleMenuParts'

export function WorkspaceContextSubmenus({
  contextMenu,
  openSubmenu,
  submenuRef,
  sharedSubmenuStyle,
  contextHitSpace,
  canArrangeAll,
  canArrangeCanvas,
  canArrangeHitSpace,
  arrangeScope,
  arrangeOrder,
  arrangeSpaceFit,
  arrangePreserveWindowSizes,
  magneticSnappingEnabled,
  onToggleMagneticSnapping,
  handleArrangeScopeSelect,
  handleArrangeOrderSelect,
  handleArrangeSpaceFitSelect,
  handleArrangePreserveWindowSizesSelect,
  sortedInstalledProviders,
  enabledQuickCommands,
  enabledQuickPhrases,
  projectRoles,
  openRoleCreator,
  keepAgentProviderSubmenuOpen,
  keepQuickMenuOpen,
  keepProjectRolesSubmenuOpen,
  keepLabelColorSubmenuOpen,
  scheduleSubmenuClose,
  openAgentLauncherForProvider,
  runQuickCommand,
  insertQuickPhrase,
  openQuickMenuSettings,
  closeContextMenu,
  closeSubmenu,
  runProjectRoleFromContextMenu,
  openRoleEditor,
  deleteProjectRole,
  createRoleFromTemplate,
  setSelectedNodeLabelColorOverride,
}: {
  contextMenu: ContextMenuState
  openSubmenu: OpenSubmenu
  submenuRef: React.RefObject<HTMLDivElement | null>
  sharedSubmenuStyle: React.CSSProperties
  contextHitSpace: WorkspaceSpaceState | null
  canArrangeAll: boolean
  canArrangeCanvas: boolean
  canArrangeHitSpace: boolean
  arrangeScope: ArrangeScope
  arrangeOrder: WorkspaceArrangeOrder
  arrangeSpaceFit: WorkspaceArrangeSpaceFit
  arrangePreserveWindowSizes: boolean
  magneticSnappingEnabled: boolean
  onToggleMagneticSnapping: () => void
  handleArrangeScopeSelect: (scope: ArrangeScope) => void
  handleArrangeOrderSelect: (order: WorkspaceArrangeOrder) => void
  handleArrangeSpaceFitSelect: (fit: WorkspaceArrangeSpaceFit) => void
  handleArrangePreserveWindowSizesSelect: (enabled: boolean) => void
  sortedInstalledProviders: AgentProvider[]
  enabledQuickCommands: QuickCommand[]
  enabledQuickPhrases: QuickPhrase[]
  projectRoles: ProjectRoleDefinition[]
  openRoleCreator: () => void
  keepAgentProviderSubmenuOpen: () => void
  keepQuickMenuOpen: () => void
  keepProjectRolesSubmenuOpen: () => void
  keepLabelColorSubmenuOpen: () => void
  scheduleSubmenuClose: () => void
  openAgentLauncherForProvider: (provider: AgentProvider) => void
  runQuickCommand: (command: QuickCommand) => Promise<void>
  insertQuickPhrase: (phrase: QuickPhrase) => void
  openQuickMenuSettings: () => void
  closeContextMenu: () => void
  closeSubmenu: () => void
  runProjectRoleFromContextMenu: (roleId: string) => void
  openRoleEditor: (roleId: string) => void
  deleteProjectRole: (roleId: string) => void
  createRoleFromTemplate: (templateId: RoleTemplateId) => void
  setSelectedNodeLabelColorOverride: (labelColorOverride: NodeLabelColorOverride) => void
}): React.JSX.Element {
  const shouldShowArrangeSubmenu = contextMenu.kind === 'pane' && openSubmenu === 'arrangeBy'
  const shouldShowAgentProviderSubmenu =
    contextMenu.kind === 'pane' &&
    openSubmenu === 'agent-providers' &&
    sortedInstalledProviders.length > 0
  const shouldShowQuickMenu = contextMenu.kind === 'pane' && openSubmenu === 'quick-menu'
  const shouldShowProjectRolesSubmenu =
    contextMenu.kind === 'pane' && openSubmenu === 'project-roles'
  const shouldShowLabelColorSubmenu =
    contextMenu.kind === 'selection' && openSubmenu === 'label-color'

  return (
    <>
      {shouldShowArrangeSubmenu ? (
        <WorkspaceContextArrangeBySubmenu
          onBack={closeSubmenu}
          onDismiss={closeContextMenu}
          submenuRef={submenuRef}
          style={sharedSubmenuStyle}
          hitSpace={contextHitSpace}
          canArrangeAll={canArrangeAll}
          canArrangeCanvas={canArrangeCanvas}
          canArrangeHitSpace={canArrangeHitSpace}
          arrangeScope={arrangeScope}
          arrangeOrder={arrangeOrder}
          arrangeSpaceFit={arrangeSpaceFit}
          preserveWindowSizes={arrangePreserveWindowSizes}
          magneticSnappingEnabled={magneticSnappingEnabled}
          onToggleMagneticSnapping={onToggleMagneticSnapping}
          onSelectScope={handleArrangeScopeSelect}
          onSelectOrder={handleArrangeOrderSelect}
          onSelectSpaceFit={handleArrangeSpaceFitSelect}
          onSelectPreserveWindowSizes={handleArrangePreserveWindowSizesSelect}
        />
      ) : null}

      {shouldShowAgentProviderSubmenu ? (
        <WorkspaceContextAgentProviderSubmenu
          onBack={closeSubmenu}
          onDismiss={closeContextMenu}
          sortedInstalledProviders={sortedInstalledProviders}
          submenuRef={submenuRef}
          style={sharedSubmenuStyle}
          keepSubmenuOpen={keepAgentProviderSubmenuOpen}
          scheduleSubmenuClose={scheduleSubmenuClose}
          openAgentLauncherForProvider={openAgentLauncherForProvider}
        />
      ) : null}

      {shouldShowQuickMenu ? (
        <WorkspaceContextQuickSubmenu
          onBack={closeSubmenu}
          onDismiss={closeContextMenu}
          commands={enabledQuickCommands}
          phrases={enabledQuickPhrases}
          submenuRef={submenuRef}
          style={sharedSubmenuStyle}
          keepSubmenuOpen={keepQuickMenuOpen}
          scheduleSubmenuClose={scheduleSubmenuClose}
          runQuickCommand={runQuickCommand}
          insertQuickPhrase={insertQuickPhrase}
          openQuickMenuSettings={() => {
            closeContextMenu()
            closeSubmenu()
            openQuickMenuSettings()
          }}
        />
      ) : null}

      {shouldShowProjectRolesSubmenu ? (
        <WorkspaceContextProjectRolesSubmenu
          onBack={closeSubmenu}
          onDismiss={closeContextMenu}
          projectRoles={projectRoles}
          submenuRef={submenuRef}
          style={sharedSubmenuStyle}
          keepSubmenuOpen={keepProjectRolesSubmenuOpen}
          scheduleSubmenuClose={scheduleSubmenuClose}
          runProjectRoleFromContextMenu={runProjectRoleFromContextMenu}
          openRoleCreator={openRoleCreator}
          openRoleEditor={openRoleEditor}
          deleteProjectRole={deleteProjectRole}
          createRoleFromTemplate={createRoleFromTemplate}
        />
      ) : null}

      {shouldShowLabelColorSubmenu ? (
        <WorkspaceContextLabelColorSubmenu
          onBack={closeSubmenu}
          submenuRef={submenuRef}
          style={sharedSubmenuStyle}
          keepSubmenuOpen={keepLabelColorSubmenuOpen}
          scheduleSubmenuClose={scheduleSubmenuClose}
          setSelectedNodeLabelColorOverride={setSelectedNodeLabelColorOverride}
          closeContextMenu={closeContextMenu}
        />
      ) : null}
    </>
  )
}
