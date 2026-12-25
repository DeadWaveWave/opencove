import React from 'react'
import { ViewportMenuSurface } from '@app/renderer/components/ViewportMenuSurface'
import { menuHoverHandler } from '@app/renderer/components/menuHoverHandler'
import { MenuItem, MenuSeparator } from '@app/renderer/components/ui/Menu'
import {
  FileTextIcon,
  GlobeIcon,
  SettingsIcon,
  TerminalIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import type { WorkspaceContextMenuProps } from './WorkspaceContextMenu.types'

type QuickCommand = WorkspaceContextMenuProps['quickCommands'][number]
type QuickPhrase = WorkspaceContextMenuProps['quickPhrases'][number]

export const QUICK_COMMAND_ICONS = {
  terminal: <TerminalIcon />,
  url: <GlobeIcon />,
} satisfies Record<QuickCommand['kind'], React.JSX.Element>

/** The person's own entries: commands, then phrases, then where to edit both. */
export function WorkspaceContextQuickSubmenu({
  commands,
  phrases,
  submenuRef,
  style,
  keepSubmenuOpen,
  scheduleSubmenuClose,
  runQuickCommand,
  insertQuickPhrase,
  openQuickMenuSettings,
  onBack,
  onDismiss,
}: {
  commands: QuickCommand[]
  phrases: QuickPhrase[]
  submenuRef: React.RefObject<HTMLDivElement | null>
  style: React.CSSProperties
  keepSubmenuOpen: () => void
  scheduleSubmenuClose: () => void
  runQuickCommand: (command: QuickCommand) => Promise<void>
  insertQuickPhrase: (phrase: QuickPhrase) => void
  openQuickMenuSettings: () => void
  onBack: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const { t } = useTranslation()

  return (
    <ViewportMenuSurface
      open={true}
      role="menu"
      aria-label={t('workspaceContextMenu.quickMenu')}
      mobileTitle={t('workspaceContextMenu.quickMenu')}
      isSubmenu
      onBack={onBack}
      onDismiss={onDismiss}
      ref={submenuRef}
      className="workspace-context-menu workspace-canvas-context-menu workspace-canvas-context-menu--submenu"
      data-testid="workspace-context-quick-menu-submenu"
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
      {commands.map(command => (
        <MenuItem
          key={command.id}
          icon={QUICK_COMMAND_ICONS[command.kind]}
          data-testid={`workspace-context-quick-command-${command.id}`}
          onClick={() => {
            void runQuickCommand(command)
          }}
        >
          {command.title}
        </MenuItem>
      ))}
      {commands.length > 0 ? <MenuSeparator /> : null}
      {phrases.map(phrase => (
        <MenuItem
          key={phrase.id}
          icon={<FileTextIcon />}
          data-testid={`workspace-context-quick-phrase-${phrase.id}`}
          onClick={() => {
            insertQuickPhrase(phrase)
          }}
        >
          {phrase.title}
        </MenuItem>
      ))}
      {phrases.length > 0 ? <MenuSeparator /> : null}
      <MenuItem
        icon={<SettingsIcon />}
        data-testid="workspace-context-customize-quick-menu"
        onClick={openQuickMenuSettings}
      >
        {t('settingsPanel.quickMenu.customize')}
      </MenuItem>
    </ViewportMenuSurface>
  )
}
