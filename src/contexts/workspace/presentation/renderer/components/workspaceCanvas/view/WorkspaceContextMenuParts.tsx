import React from 'react'
import { AgentProviderIcon } from '@app/renderer/components/AgentProviderIcon'
import { ViewportMenuSurface } from '@app/renderer/components/ViewportMenuSurface'
import { menuHoverHandler } from '@app/renderer/components/menuHoverHandler'
import { MenuItem, MenuSeparator } from '@app/renderer/components/ui/Menu'
import {
  BookmarkIcon,
  FocusIcon,
  GlobeIcon,
  GridIcon,
  NoteIcon,
  TaskIcon,
  TerminalIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { PluginIcon } from '@contexts/plugins/presentation/renderer/PluginIcon'
import { useTranslation } from '@app/renderer/i18n'
import {
  AGENT_PROVIDER_LABEL,
  type AgentProvider,
  type QuickCommand,
} from '@contexts/settings/domain/agentSettings'
import type { NodeLabelColorOverride } from '@shared/types/labelColor'
import { QUICK_COMMAND_ICONS } from './WorkspaceContextQuickSubmenu'
import { WorkspaceContextRoleMenuItems } from './WorkspaceContextRoleMenuParts'
import { WorkspaceLabelColorChoices } from './WorkspaceLabelColorChoices'
import { useLocalPluginContributions } from '@contexts/plugins/presentation/renderer/useLocalPluginContributions'
import type { CanvasMenuShortcuts } from './useCanvasMenuShortcuts'

export function WorkspaceContextPaneMenuContent({
  shortcuts,
  createTerminalNode,
  createNoteNodeFromContextMenu,
  createWebsiteNodeFromContextMenu,
  createPluginNodeFromContextMenu,
  websiteWindowsEnabled,
  createTaskFromContextMenu,
  roleButtonRef,
  openProjectRolesSubmenu,
  isProjectRolesSubmenuOpen,
  defaultAgentProvider,
  openAgentLauncher,
  createSpaceFromContextMenu,
  canCreateSpace,
  openAgentProviderSubmenu,
  agentProviderToggleRef,
  isLoadingInstalledProviders,
  isAgentProviderSubmenuOpen,
  pinnedQuickCommands,
  runQuickCommand,
  quickMenuButtonRef,
  openQuickMenu,
  isQuickMenuOpen,
  canArrangeCurrentScope,
  commitArrangeAndClose,
  arrangeByButtonRef,
  openArrangeSubmenu,
  isArrangeSubmenuOpen,
}: {
  shortcuts: CanvasMenuShortcuts
  createTerminalNode: () => Promise<void>
  createNoteNodeFromContextMenu: () => void
  createWebsiteNodeFromContextMenu: () => void
  createPluginNodeFromContextMenu: (pluginId: string) => void
  websiteWindowsEnabled: boolean
  createTaskFromContextMenu: () => void
  roleButtonRef: React.RefObject<HTMLButtonElement | null>
  openProjectRolesSubmenu: () => void
  isProjectRolesSubmenuOpen: boolean
  defaultAgentProvider: AgentProvider
  openAgentLauncher: () => void
  createSpaceFromContextMenu: () => void
  canCreateSpace: boolean
  openAgentProviderSubmenu: () => void
  agentProviderToggleRef: React.RefObject<HTMLButtonElement | null>
  isLoadingInstalledProviders: boolean
  isAgentProviderSubmenuOpen: boolean
  pinnedQuickCommands: QuickCommand[]
  runQuickCommand: (command: QuickCommand) => Promise<void>
  quickMenuButtonRef: React.RefObject<HTMLButtonElement | null>
  openQuickMenu: () => void
  isQuickMenuOpen: boolean
  canArrangeCurrentScope: boolean
  commitArrangeAndClose: () => void
  arrangeByButtonRef: React.RefObject<HTMLButtonElement | null>
  openArrangeSubmenu: () => void
  isArrangeSubmenuOpen: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const localPlugins = useLocalPluginContributions('contextMenu')

  return (
    <>
      <div className="cove-menu-split">
        <MenuItem
          icon={<AgentProviderIcon provider={defaultAgentProvider} />}
          shortcut={shortcuts.createAgent}
          data-testid="workspace-context-run-default-agent"
          onClick={openAgentLauncher}
        >
          {t('workspaceContextMenu.newAgent', {
            agent: AGENT_PROVIDER_LABEL[defaultAgentProvider],
          })}
        </MenuItem>
        <MenuItem
          ref={agentProviderToggleRef}
          data-testid="workspace-context-run-agent-provider-toggle"
          aria-label={t('workspaceContextMenu.chooseAgent')}
          submenu={{ open: isAgentProviderSubmenuOpen, loading: isLoadingInstalledProviders }}
          onMouseEnter={menuHoverHandler(openAgentProviderSubmenu)}
          onClick={openAgentProviderSubmenu}
        />
      </div>
      <MenuItem
        icon={<TerminalIcon />}
        shortcut={shortcuts.createTerminal}
        data-testid="workspace-context-new-terminal"
        onClick={() => {
          void createTerminalNode()
        }}
      >
        {t('workspaceContextMenu.newTerminal')}
      </MenuItem>
      <MenuItem
        icon={<NoteIcon />}
        shortcut={shortcuts.createNote}
        data-testid="workspace-context-new-note"
        onClick={createNoteNodeFromContextMenu}
      >
        {t('workspaceContextMenu.newNote')}
      </MenuItem>
      <MenuItem
        icon={<TaskIcon />}
        data-testid="workspace-context-new-task"
        onClick={createTaskFromContextMenu}
      >
        {t('workspaceContextMenu.newTask')}
      </MenuItem>
      {websiteWindowsEnabled ? (
        <MenuItem
          icon={<GlobeIcon />}
          data-testid="workspace-context-new-website"
          onClick={createWebsiteNodeFromContextMenu}
        >
          {t('workspaceContextMenu.newWebsite')}
        </MenuItem>
      ) : null}
      {localPlugins.map(plugin => (
        <MenuItem
          key={plugin.id}
          icon={<PluginIcon pluginId={plugin.id} />}
          data-testid={`workspace-context-new-plugin-${plugin.id}`}
          onClick={() => createPluginNodeFromContextMenu(plugin.id)}
        >
          {plugin.displayName}
        </MenuItem>
      ))}
      {canCreateSpace ? (
        <MenuItem
          icon={<FocusIcon />}
          data-testid="workspace-context-create-space"
          onClick={createSpaceFromContextMenu}
        >
          {t('workspaceContextMenu.createSpace')}
        </MenuItem>
      ) : null}

      <MenuSeparator />

      <div className="cove-menu-split">
        <MenuItem
          icon={<GridIcon />}
          data-testid="workspace-context-arrange"
          disabled={!canArrangeCurrentScope}
          onClick={commitArrangeAndClose}
        >
          {t('workspaceContextMenu.arrange')}
        </MenuItem>
        <MenuItem
          ref={arrangeByButtonRef}
          data-testid="workspace-context-arrange-by"
          aria-label={t('workspaceContextMenu.arrangeBy')}
          submenu={{ open: isArrangeSubmenuOpen }}
          onMouseEnter={menuHoverHandler(openArrangeSubmenu)}
          onClick={openArrangeSubmenu}
        />
      </div>

      <MenuSeparator />

      {pinnedQuickCommands.map(command => (
        <MenuItem
          key={command.id}
          icon={QUICK_COMMAND_ICONS[command.kind]}
          data-testid={`workspace-context-quick-command-pinned-${command.id}`}
          onClick={() => {
            void runQuickCommand(command)
          }}
        >
          {command.title}
        </MenuItem>
      ))}
      <WorkspaceContextRoleMenuItems
        roleButtonRef={roleButtonRef}
        openProjectRolesSubmenu={openProjectRolesSubmenu}
        isProjectRolesSubmenuOpen={isProjectRolesSubmenuOpen}
      />
      <MenuItem
        ref={quickMenuButtonRef}
        icon={<BookmarkIcon />}
        data-testid="workspace-context-quick-menu"
        submenu={{ open: isQuickMenuOpen }}
        onMouseEnter={menuHoverHandler(openQuickMenu)}
        onClick={openQuickMenu}
      >
        {t('workspaceContextMenu.quickMenu')}
      </MenuItem>
    </>
  )
}

export function WorkspaceContextAgentProviderSubmenu({
  sortedInstalledProviders,
  submenuRef,
  style,
  keepSubmenuOpen,
  scheduleSubmenuClose,
  openAgentLauncherForProvider,
  onBack,
  onDismiss,
}: {
  sortedInstalledProviders: AgentProvider[]
  submenuRef: React.RefObject<HTMLDivElement | null>
  style: React.CSSProperties
  keepSubmenuOpen: () => void
  scheduleSubmenuClose: () => void
  openAgentLauncherForProvider: (provider: AgentProvider) => void
  onBack: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <ViewportMenuSurface
      open={true}
      role="menu"
      aria-label={t('workspaceContextMenu.chooseAgent')}
      mobileTitle={t('workspaceContextMenu.chooseAgent')}
      isSubmenu
      onBack={onBack}
      onDismiss={onDismiss}
      ref={submenuRef}
      className="workspace-context-menu workspace-canvas-context-menu workspace-canvas-context-menu--submenu"
      data-testid="workspace-context-run-agent-provider-menu"
      placement={{
        type: 'absolute',
        top: style.top as number,
        left: style.left as number,
      }}
      style={{
        maxHeight: style.maxHeight,
      }}
      onMouseEnter={menuHoverHandler(keepSubmenuOpen)}
      onMouseLeave={scheduleSubmenuClose}
    >
      {sortedInstalledProviders.map(provider => (
        <MenuItem
          key={provider}
          icon={<AgentProviderIcon provider={provider} />}
          data-testid={`workspace-context-run-agent-${provider}`}
          onClick={() => {
            openAgentLauncherForProvider(provider)
          }}
        >
          {AGENT_PROVIDER_LABEL[provider]}
        </MenuItem>
      ))}
    </ViewportMenuSurface>
  )
}

export function WorkspaceContextLabelColorSubmenu({
  submenuRef,
  style,
  keepSubmenuOpen,
  scheduleSubmenuClose,
  setSelectedNodeLabelColorOverride,
  closeContextMenu,
  onBack,
}: {
  submenuRef: React.RefObject<HTMLDivElement | null>
  style: React.CSSProperties
  keepSubmenuOpen: () => void
  scheduleSubmenuClose: () => void
  setSelectedNodeLabelColorOverride: (labelColorOverride: NodeLabelColorOverride) => void
  closeContextMenu: () => void
  onBack: () => void
}): React.JSX.Element {
  const { t } = useTranslation()

  return (
    <ViewportMenuSurface
      open={true}
      mobileTitle={t('labelColors.title')}
      isSubmenu
      onBack={onBack}
      onDismiss={closeContextMenu}
      ref={submenuRef}
      className="workspace-context-menu workspace-canvas-context-menu workspace-canvas-context-menu--submenu"
      data-testid="workspace-selection-label-color-menu"
      placement={{
        type: 'absolute',
        top: style.top as number,
        left: style.left as number,
      }}
      style={{
        maxHeight: style.maxHeight,
      }}
      onMouseEnter={menuHoverHandler(keepSubmenuOpen)}
      onMouseLeave={scheduleSubmenuClose}
    >
      <WorkspaceLabelColorChoices
        onChoose={override => {
          setSelectedNodeLabelColorOverride(override)
          closeContextMenu()
        }}
      />
    </ViewportMenuSurface>
  )
}
