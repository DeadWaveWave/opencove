import React from 'react'
import { MenuCheckboxItem, MenuSeparator } from '@app/renderer/components/ui/Menu'
import { ViewportMenuSurface } from '@app/renderer/components/ViewportMenuSurface'
import { useTranslation } from '@app/renderer/i18n'
import type { WorkspaceSpaceState } from '../../../types'
import type {
  WorkspaceArrangeOrder,
  WorkspaceArrangeSpaceFit,
} from '../../../utils/workspaceArrange'

export type ArrangeScope = 'all' | 'canvas' | 'space'

export function WorkspaceContextArrangeBySubmenu({
  submenuRef,
  style,
  hitSpace,
  canArrangeAll,
  canArrangeCanvas,
  canArrangeHitSpace,
  arrangeScope,
  arrangeOrder,
  arrangeSpaceFit,
  preserveWindowSizes,
  magneticSnappingEnabled,
  onSelectScope,
  onSelectOrder,
  onSelectSpaceFit,
  onSelectPreserveWindowSizes,
  onToggleMagneticSnapping,
  onBack,
  onDismiss,
}: {
  submenuRef: React.RefObject<HTMLDivElement | null>
  style: React.CSSProperties
  hitSpace: WorkspaceSpaceState | null
  canArrangeAll: boolean
  canArrangeCanvas: boolean
  canArrangeHitSpace: boolean
  arrangeScope: ArrangeScope
  arrangeOrder: WorkspaceArrangeOrder
  arrangeSpaceFit: WorkspaceArrangeSpaceFit
  preserveWindowSizes: boolean
  magneticSnappingEnabled: boolean
  onSelectScope: (scope: ArrangeScope) => void
  onSelectOrder: (order: WorkspaceArrangeOrder) => void
  onSelectSpaceFit: (fit: WorkspaceArrangeSpaceFit) => void
  onSelectPreserveWindowSizes: (enabled: boolean) => void
  onToggleMagneticSnapping: () => void
  onBack: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const { t } = useTranslation()

  return (
    <ViewportMenuSurface
      open={true}
      role="menu"
      aria-label={t('workspaceContextMenu.arrangeBy')}
      mobileTitle={t('workspaceContextMenu.arrangeBy')}
      isSubmenu
      onBack={onBack}
      onDismiss={onDismiss}
      ref={submenuRef}
      className="workspace-context-menu workspace-context-menu--submenu workspace-canvas-context-menu workspace-canvas-context-menu--submenu"
      data-testid="workspace-context-arrange-by-menu"
      placement={{
        type: 'absolute',
        top: style.top as number,
        left: style.left as number,
      }}
      style={{
        maxHeight: style.maxHeight,
      }}
    >
      <MenuCheckboxItem
        data-testid="workspace-context-arrange-scope-all"
        checked={arrangeScope === 'all'}
        disabled={!canArrangeAll}
        onCheckedChange={() => onSelectScope('all')}
      >
        {t('workspaceArrangeMenu.scopeAll')}
      </MenuCheckboxItem>
      <MenuCheckboxItem
        data-testid="workspace-context-arrange-scope-canvas"
        checked={arrangeScope === 'canvas'}
        disabled={!canArrangeCanvas}
        onCheckedChange={() => onSelectScope('canvas')}
      >
        {t('workspaceArrangeMenu.scopeCanvas')}
      </MenuCheckboxItem>
      {hitSpace ? (
        <MenuCheckboxItem
          data-testid="workspace-context-arrange-scope-space"
          checked={arrangeScope === 'space'}
          disabled={!canArrangeHitSpace}
          onCheckedChange={() => onSelectScope('space')}
        >
          {t('workspaceArrangeMenu.scopeSpace')}
        </MenuCheckboxItem>
      ) : null}

      <MenuSeparator />
      <MenuCheckboxItem
        data-testid="workspace-context-arrange-order-position"
        checked={arrangeOrder === 'position'}
        onCheckedChange={() => onSelectOrder('position')}
      >
        {t('workspaceArrangeMenu.orderPosition')}
      </MenuCheckboxItem>
      <MenuCheckboxItem
        data-testid="workspace-context-arrange-order-created"
        checked={arrangeOrder === 'createdAt'}
        onCheckedChange={() => onSelectOrder('createdAt')}
      >
        {t('workspaceArrangeMenu.orderCreatedAt')}
      </MenuCheckboxItem>

      <MenuSeparator />
      <MenuCheckboxItem
        data-testid="workspace-context-arrange-space-fit-tight"
        checked={arrangeSpaceFit === 'tight'}
        onCheckedChange={() => onSelectSpaceFit('tight')}
      >
        {t('workspaceArrangeMenu.spaceFitTight')}
      </MenuCheckboxItem>
      <MenuCheckboxItem
        data-testid="workspace-context-arrange-space-fit-keep"
        checked={arrangeSpaceFit === 'keep'}
        onCheckedChange={() => onSelectSpaceFit('keep')}
      >
        {t('workspaceArrangeMenu.spaceFitKeep')}
      </MenuCheckboxItem>

      <MenuSeparator />
      <MenuCheckboxItem
        data-testid="workspace-context-arrange-preserve-window-sizes"
        checked={preserveWindowSizes}
        onCheckedChange={onSelectPreserveWindowSizes}
      >
        {t('workspaceArrangeMenu.preserveWindowSizes')}
      </MenuCheckboxItem>
      <MenuCheckboxItem
        data-testid="workspace-context-magnetic-snapping"
        checked={magneticSnappingEnabled}
        onCheckedChange={onToggleMagneticSnapping}
      >
        {t('workspaceArrangeMenu.magneticSnapping')}
      </MenuCheckboxItem>
    </ViewportMenuSurface>
  )
}
