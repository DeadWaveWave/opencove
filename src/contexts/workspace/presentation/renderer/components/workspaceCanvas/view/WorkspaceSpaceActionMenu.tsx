import { PluginContextCommands } from '@contexts/plugins/presentation/renderer/PluginContextCommands'
import React from 'react'
import { ViewportMenuSurface } from '@app/renderer/components/ViewportMenuSurface'
import { useCompactViewport } from '@app/renderer/components/useCompactViewport'
import { menuHoverHandler } from '@app/renderer/components/menuHoverHandler'
import {
  CheckIcon,
  ChevronRightIcon,
  CodeIcon,
  CopyIcon,
  FolderOpenIcon,
  GitBranchIcon,
  GridIcon,
  PackageIcon,
  TerminalIcon,
  UndoIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import type { WorkspacePathOpener, WorkspacePathOpenerRef } from '@shared/contracts/dto'
import { LABEL_COLORS, type LabelColor } from '@shared/types/labelColor'
import type { SpaceActionMenuState } from '../types'
import { useWorkspaceCollapse } from '../collapse/WorkspaceCollapseContext'
import {
  MENU_WIDTH,
  SUBMENU_CLOSE_DELAY_MS,
  SUBMENU_GAP,
  SUBMENU_MAX_HEIGHT,
  VIEWPORT_PADDING,
  placeSubmenuAtItem,
} from './WorkspaceContextMenu.helpers'

interface WorkspaceSpaceActionMenuProps {
  menu: SpaceActionMenuState | null
  availableOpeners: WorkspacePathOpener[]
  canArrange?: boolean
  canCreateWorktree: boolean
  canArchive: boolean
  currentLabelColor?: LabelColor | null
  preserveWindowSizes?: boolean
  closeMenu: () => void
  setSpaceLabelColor: (spaceId: string, labelColor: LabelColor | null) => void
  onChangePreserveWindowSizes?: (enabled: boolean) => void
  onArrange?: (spaceId: string) => void
  onCreateWorktree: (anchor: { x: number; y: number }) => void
  onArchive: (anchor: { x: number; y: number }) => void
  onCopyPath: () => void | Promise<void>
  onOpenPath: (openerId: WorkspacePathOpenerRef) => void | Promise<void>
}

const SUBMENU_WIDTH = MENU_WIDTH
const SPACE_ACTION_MENU_WIDTH = 220

function renderMark(checked: boolean): React.JSX.Element {
  return checked ? (
    <CheckIcon className="workspace-context-menu__mark" />
  ) : (
    <span className="workspace-context-menu__mark" aria-hidden="true" />
  )
}

/** Terminal apps: sorted right after the file manager and shown with the terminal icon. */
const TERMINAL_OPENER_IDS: ReadonlySet<WorkspacePathOpenerRef> = new Set([
  'terminal',
  'iterm',
  'warp',
  'ghostty',
  'wezterm',
])

function getWorkspacePathOpenerSortRank(opener: WorkspacePathOpener): number {
  // Custom targets come last, in the order they were saved.
  if (opener.kind === 'custom') {
    return 3
  }

  const openerId = opener.id
  if (openerId === 'finder') {
    return 0
  }

  if (TERMINAL_OPENER_IDS.has(openerId)) {
    return 1
  }

  return 2
}

function sortWorkspacePathOpeners(openers: WorkspacePathOpener[]): WorkspacePathOpener[] {
  return [...openers].sort((left, right) => {
    const rankDifference =
      getWorkspacePathOpenerSortRank(left) - getWorkspacePathOpenerSortRank(right)

    if (rankDifference !== 0) {
      return rankDifference
    }

    if (left.kind === 'custom') {
      return 0
    }

    return left.label.localeCompare(right.label, undefined, { sensitivity: 'base' })
  })
}

export function WorkspaceSpaceActionMenu({
  menu,
  availableOpeners,
  canArrange = true,
  canCreateWorktree,
  canArchive,
  currentLabelColor = null,
  preserveWindowSizes = false,
  closeMenu,
  setSpaceLabelColor,
  onChangePreserveWindowSizes,
  onArrange,
  onCreateWorktree,
  onArchive,
  onCopyPath,
  onOpenPath,
}: WorkspaceSpaceActionMenuProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const collapse = useWorkspaceCollapse()
  const compact = useCompactViewport()
  const [openSubmenu, setOpenSubmenu] = React.useState<'open' | null>(null)
  const [pinnedSubmenu, setPinnedSubmenu] = React.useState<'open' | null>(null)
  const closeSubmenuTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const openButtonRef = React.useRef<HTMLButtonElement | null>(null)
  const submenuRef = React.useRef<HTMLDivElement | null>(null)
  const [measuredSubmenuSize, setMeasuredSubmenuSize] = React.useState<{
    width: number
    height: number
  } | null>(null)
  const sortedOpeners = React.useMemo(
    () => sortWorkspacePathOpeners(availableOpeners),
    [availableOpeners],
  )

  const cancelScheduledSubmenuClose = React.useCallback(() => {
    if (closeSubmenuTimeoutRef.current === null) {
      return
    }

    clearTimeout(closeSubmenuTimeoutRef.current)
    closeSubmenuTimeoutRef.current = null
  }, [])

  const scheduleSubmenuClose = React.useCallback(() => {
    cancelScheduledSubmenuClose()
    if (compact || pinnedSubmenu !== null) {
      return
    }

    closeSubmenuTimeoutRef.current = setTimeout(() => {
      closeSubmenuTimeoutRef.current = null
      setOpenSubmenu(null)
    }, SUBMENU_CLOSE_DELAY_MS)
  }, [cancelScheduledSubmenuClose, compact, pinnedSubmenu])

  const openSubmenuTransient = React.useCallback(
    (submenu: 'open') => {
      cancelScheduledSubmenuClose()
      setPinnedSubmenu(null)
      setOpenSubmenu(submenu)
    },
    [cancelScheduledSubmenuClose],
  )

  const openSubmenuPinned = React.useCallback(
    (submenu: 'open') => {
      cancelScheduledSubmenuClose()
      setPinnedSubmenu(submenu)
      setOpenSubmenu(submenu)
    },
    [cancelScheduledSubmenuClose],
  )

  const closeSubmenu = React.useCallback(() => {
    cancelScheduledSubmenuClose()
    setPinnedSubmenu(null)
    setOpenSubmenu(null)
  }, [cancelScheduledSubmenuClose])

  React.useEffect(() => {
    cancelScheduledSubmenuClose()
    setOpenSubmenu(null)
    setPinnedSubmenu(null)
  }, [cancelScheduledSubmenuClose, menu?.spaceId, menu?.x, menu?.y])

  React.useEffect(() => {
    return () => {
      cancelScheduledSubmenuClose()
    }
  }, [cancelScheduledSubmenuClose])

  React.useLayoutEffect(() => {
    if (!openSubmenu) {
      setMeasuredSubmenuSize(null)
      return
    }

    const submenuElement = submenuRef.current
    if (!submenuElement) {
      setMeasuredSubmenuSize(null)
      return
    }

    const nextRect = submenuElement.getBoundingClientRect()
    setMeasuredSubmenuSize(previous =>
      previous !== null &&
      Math.abs(previous.width - nextRect.width) < 0.5 &&
      Math.abs(previous.height - nextRect.height) < 0.5
        ? previous
        : { width: nextRect.width, height: nextRect.height },
    )
  }, [openSubmenu, menu?.spaceId, menu?.x, menu?.y, sortedOpeners.length])

  if (!menu) {
    return null
  }

  const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? 720 : window.innerHeight
  const menuLeft = Math.min(menu.x, viewportWidth - SPACE_ACTION_MENU_WIDTH - VIEWPORT_PADDING)
  const menuTop = Math.min(menu.y, viewportHeight - 120)
  const shouldShowOpenSubmenu = openSubmenu === 'open' && sortedOpeners.length > 0
  const rootMenuRect = {
    left: menuLeft,
    top: menuTop,
    width: SPACE_ACTION_MENU_WIDTH,
    height: 0,
  }
  const activeSubmenuAnchor = openSubmenu === 'open' ? openButtonRef.current : null
  const measuredSubmenuAnchorRect = activeSubmenuAnchor?.getBoundingClientRect() ?? null
  const submenuMaxHeight = Math.min(SUBMENU_MAX_HEIGHT, viewportHeight - VIEWPORT_PADDING * 2)
  const submenuVisibleHeight =
    measuredSubmenuSize !== null
      ? Math.min(submenuMaxHeight, measuredSubmenuSize.height)
      : submenuMaxHeight
  const submenuPlacement = placeSubmenuAtItem({
    parentMenuRect: rootMenuRect,
    itemRect: measuredSubmenuAnchorRect
      ? {
          left: measuredSubmenuAnchorRect.left,
          top: measuredSubmenuAnchorRect.top,
          width: measuredSubmenuAnchorRect.width,
          height: measuredSubmenuAnchorRect.height,
        }
      : rootMenuRect,
    submenuSize: {
      width: measuredSubmenuSize?.width ?? SUBMENU_WIDTH,
      height: submenuVisibleHeight,
    },
    viewport: { width: viewportWidth, height: viewportHeight },
    gap: SUBMENU_GAP,
  })
  const submenuStyle = {
    maxHeight: submenuMaxHeight,
    overflow: 'auto',
  } as const

  return (
    <>
      <ViewportMenuSurface
        open={true}
        mobileTitle={t('spaceActions.title')}
        onDismiss={closeMenu}
        dismissOnEscape
        className="workspace-context-menu workspace-space-action-menu"
        data-testid="workspace-space-action-menu"
        placement={{
          type: 'absolute',
          top: menuTop,
          left: menuLeft,
        }}
        onMouseEnter={cancelScheduledSubmenuClose}
        onMouseLeave={scheduleSubmenuClose}
      >
        <div
          className="workspace-space-action-menu__color-strip"
          data-testid="workspace-space-action-label-color-menu"
        >
          <button
            type="button"
            className={`workspace-space-action-menu__color-button${currentLabelColor === null ? ' workspace-space-action-menu__color-button--selected' : ''}`}
            data-testid="workspace-space-action-label-color-none"
            aria-label={t('labelColors.none')}
            aria-pressed={currentLabelColor === null}
            title={t('labelColors.none')}
            onClick={() => {
              setSpaceLabelColor(menu.spaceId, null)
              closeMenu()
            }}
          >
            <span
              className="workspace-label-color-menu__dot workspace-label-color-menu__dot--none"
              aria-hidden="true"
            />
          </button>

          {LABEL_COLORS.map(color => {
            const selected = currentLabelColor === color

            return (
              <button
                key={color}
                type="button"
                className={`workspace-space-action-menu__color-button${selected ? ' workspace-space-action-menu__color-button--selected' : ''}`}
                data-testid={`workspace-space-action-label-color-${color}`}
                aria-label={t(`labelColors.${color}`)}
                aria-pressed={selected}
                title={t(`labelColors.${color}`)}
                onClick={() => {
                  setSpaceLabelColor(menu.spaceId, color)
                  closeMenu()
                }}
              >
                <span
                  className="workspace-label-color-menu__dot"
                  data-cove-label-color={color}
                  aria-hidden="true"
                />
              </button>
            )
          })}
        </div>

        <div className="workspace-context-menu__separator" />

        {canCreateWorktree ? (
          <button
            type="button"
            data-testid="workspace-space-action-create"
            onClick={event => {
              const rect = event.currentTarget.getBoundingClientRect()
              onCreateWorktree({ x: Math.round(rect.left), y: Math.round(rect.top) })
              closeMenu()
            }}
          >
            <GitBranchIcon className="workspace-context-menu__icon" />
            <span className="workspace-context-menu__label">
              {t('spaceActions.createWorktree')}
            </span>
          </button>
        ) : null}

        {canArchive ? (
          <button
            type="button"
            data-testid="workspace-space-action-archive"
            onClick={event => {
              const rect = event.currentTarget.getBoundingClientRect()
              onArchive({ x: Math.round(rect.left), y: Math.round(rect.top) })
              closeMenu()
            }}
          >
            <PackageIcon className="workspace-context-menu__icon" />
            <span className="workspace-context-menu__label">{t('spaceActions.archive')}</span>
          </button>
        ) : null}

        <button
          type="button"
          data-testid="workspace-space-action-copy-path"
          onClick={() => {
            void Promise.resolve(onCopyPath()).finally(closeMenu)
          }}
        >
          <CopyIcon className="workspace-context-menu__icon" />
          <span className="workspace-context-menu__label">{t('spaceActions.copyPath')}</span>
        </button>

        {sortedOpeners.length > 0 ? (
          <button
            type="button"
            data-testid="workspace-space-action-open"
            ref={openButtonRef}
            aria-haspopup="menu"
            aria-expanded={shouldShowOpenSubmenu}
            onMouseEnter={menuHoverHandler(() => openSubmenuTransient('open'))}
            onClick={() => openSubmenuPinned('open')}
          >
            <FolderOpenIcon className="workspace-context-menu__icon" />
            <span className="workspace-context-menu__label">{t('spaceActions.open')}</span>
            <ChevronRightIcon className="workspace-context-menu__icon workspace-space-action-menu__chevron" />
          </button>
        ) : null}

        <div className="workspace-context-menu__separator" />

        {onChangePreserveWindowSizes ? (
          <button
            type="button"
            data-testid="workspace-space-action-preserve-window-sizes"
            aria-pressed={preserveWindowSizes}
            onClick={() => {
              onChangePreserveWindowSizes(!preserveWindowSizes)
            }}
          >
            {renderMark(preserveWindowSizes)}
            <span className="workspace-context-menu__label">
              {t('workspaceArrangeMenu.preserveWindowSizes')}
            </span>
          </button>
        ) : null}

        {collapse.canUndoArrange(menu.spaceId) ? (
          <button
            type="button"
            data-testid={`workspace-space-undo-arrange-${menu.spaceId}`}
            onClick={() => {
              collapse.undoArrange(menu.spaceId)
              closeMenu()
            }}
          >
            <UndoIcon className="workspace-context-menu__icon" />
            <span className="workspace-context-menu__label">{t('spaceCollapse.undoArrange')}</span>
          </button>
        ) : null}

        {onArrange ? (
          <button
            type="button"
            data-testid="workspace-space-action-arrange"
            disabled={!canArrange}
            onClick={() => {
              onArrange(menu.spaceId)
              closeMenu()
            }}
          >
            <GridIcon className="workspace-context-menu__icon" />
            <span className="workspace-context-menu__label">
              {t('spaceActions.arrangeInSpace')}
            </span>
          </button>
        ) : null}
        <PluginContextCommands surface="space" spaceId={menu.spaceId} onClose={closeMenu} />
      </ViewportMenuSurface>

      {shouldShowOpenSubmenu ? (
        <ViewportMenuSurface
          ref={submenuRef}
          open={true}
          mobileTitle={t('spaceActions.open')}
          isSubmenu
          onBack={closeSubmenu}
          onDismiss={closeMenu}
          className="workspace-context-menu workspace-space-action-menu workspace-space-action-menu--submenu"
          data-testid="workspace-space-action-open-menu"
          placement={{
            type: 'absolute',
            top: submenuPlacement.top,
            left: submenuPlacement.left,
          }}
          style={submenuStyle}
          onMouseEnter={menuHoverHandler(() => {
            cancelScheduledSubmenuClose()
            setPinnedSubmenu(null)
            setOpenSubmenu('open')
          })}
          onMouseLeave={scheduleSubmenuClose}
        >
          {sortedOpeners.map(opener => (
            <button
              key={opener.id}
              type="button"
              data-testid={`workspace-space-action-open-${opener.id}`}
              onClick={() => {
                void Promise.resolve(onOpenPath(opener.id)).finally(closeMenu)
              }}
            >
              {opener.id === 'finder' ? (
                <FolderOpenIcon className="workspace-context-menu__icon" />
              ) : TERMINAL_OPENER_IDS.has(opener.id) ? (
                <TerminalIcon className="workspace-context-menu__icon" />
              ) : opener.kind === 'custom' ? (
                <PackageIcon className="workspace-context-menu__icon" />
              ) : (
                <CodeIcon className="workspace-context-menu__icon" />
              )}
              <span className="workspace-context-menu__label">{opener.label}</span>
            </button>
          ))}
        </ViewportMenuSurface>
      ) : null}
    </>
  )
}
