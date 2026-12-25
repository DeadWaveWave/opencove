import React, { useRef, useState } from 'react'
import { EyeIcon, EyeOffIcon, PinIcon } from '@app/renderer/components/ui/pixelIcons'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { MenuCheckboxItem, MenuRoleScope } from '@app/renderer/components/ui/Menu'
import { ViewportMenuSurface } from '@app/renderer/components/ViewportMenuSurface'
import { useTranslation } from '@app/renderer/i18n'
import type { SidebarViewMode } from '../utils/sidebarView'

const MODES: { mode: SidebarViewMode; icon: React.ReactNode }[] = [
  { mode: 'focus', icon: <PinIcon size={18} /> },
  { mode: 'normal', icon: <EyeIcon size={18} /> },
  { mode: 'all', icon: <EyeOffIcon size={18} /> },
]

/**
 * What the project's tree shows: pinned items only, everything not hidden, or everything. The
 * button stays in sight while the tree is not the usual one, and turns amber while it leaves out
 * an Agent that waits for you.
 */
export function SidebarViewMenu({
  mode,
  hiddenWaitingCount,
  onChange,
}: {
  mode: SidebarViewMode
  hiddenWaitingCount: number
  onChange: (mode: SidebarViewMode) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)
  const label = t('sidebar.viewMode.label')
  const hiddenWaiting =
    hiddenWaitingCount > 0 ? t('sidebar.hiddenAttention', { count: hiddenWaitingCount }) : null

  return (
    <>
      <IconButton
        ref={buttonRef}
        size="xs"
        className="workspace-sidebar__action"
        data-testid="workspace-sidebar-view-mode"
        data-attention={hiddenWaiting ? '' : undefined}
        data-in-use={mode === 'normal' ? undefined : ''}
        label={hiddenWaiting ? `${label}: ${hiddenWaiting}` : label}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          setAnchor(previous => (previous ? null : { x: rect.left, y: rect.bottom }))
        }}
      >
        <EyeIcon size={18} />
      </IconButton>
      <ViewportMenuSurface
        open={anchor !== null}
        className="workspace-context-menu workspace-sidebar-view-menu"
        data-testid="workspace-sidebar-view-menu"
        role="menu"
        aria-label={label}
        placement={{
          type: 'point',
          point: anchor ?? { x: 0, y: 0 },
          gapY: 4,
          estimatedSize: { width: 200, height: 110 },
        }}
        dismissOnPointerDownOutside
        dismissOnEscape
        dismissIgnoreRefs={[buttonRef]}
        onDismiss={() => setAnchor(null)}
      >
        <MenuRoleScope>
          {MODES.map(({ mode: option, icon }) => (
            <MenuCheckboxItem
              key={option}
              icon={icon}
              checked={option === mode}
              data-testid={`workspace-sidebar-view-mode-${option}`}
              onCheckedChange={() => {
                setAnchor(null)
                onChange(option)
              }}
            >
              {t(`sidebar.viewMode.${option}`)}
            </MenuCheckboxItem>
          ))}
        </MenuRoleScope>
      </ViewportMenuSurface>
    </>
  )
}
