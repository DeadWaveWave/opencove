import React from 'react'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { MenuCheckboxItem } from '@app/renderer/components/ui/Menu'
import { TagIcon } from '@app/renderer/components/ui/pixelIcons'
import { ViewportMenuSurface } from '@app/renderer/components/ViewportMenuSurface'
import { useTranslation } from '@app/renderer/i18n'
import { LABEL_COLORS, type LabelColor } from '@shared/types/labelColor'

/** Dims the windows without one label colour. Nothing shows until a label is in use. */
export function WorkspaceLabelColorFilter({
  usedColors,
  activeColor,
  onToggle,
}: {
  usedColors: LabelColor[]
  activeColor: LabelColor | null
  onToggle: (color: LabelColor) => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const [anchor, setAnchor] = React.useState<{ x: number; y: number } | null>(null)
  // The active colour stays listed after its last window loses it, so the filter can be undone.
  const colors = LABEL_COLORS.filter(color => usedColors.includes(color) || color === activeColor)
  if (colors.length === 0) {
    return null
  }
  const choose = (color: LabelColor | null): void => {
    setAnchor(null)
    if (color) {
      onToggle(color)
    }
  }
  return (
    <>
      <IconButton
        ref={triggerRef}
        label={
          activeColor
            ? t('canvasNavigator.filteredBy', { color: t(`labelColors.${activeColor}`) })
            : t('canvasNavigator.filter')
        }
        className="workspace-canvas-navigator__button"
        data-testid="workspace-label-color-filter"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          setAnchor(anchor ? null : { x: rect.left, y: rect.top - 6 })
        }}
      >
        {activeColor ? (
          <span
            className="cove-label-dot cove-label-dot--solid"
            data-cove-label-color={activeColor}
            aria-hidden="true"
          />
        ) : (
          <TagIcon />
        )}
      </IconButton>
      {anchor ? (
        <ViewportMenuSurface
          open
          role="menu"
          mobileTitle={t('canvasNavigator.filter')}
          aria-label={t('canvasNavigator.filter')}
          className="workspace-context-menu"
          data-testid="workspace-label-color-filter-menu"
          placement={{
            type: 'point',
            point: anchor,
            estimatedSize: { width: 180, height: colors.length * 28 + 40 },
            alignY: 'end',
          }}
          onDismiss={() => setAnchor(null)}
          dismissOnEscape
          dismissOnPointerDownOutside
          dismissIgnoreRefs={[triggerRef]}
        >
          <MenuCheckboxItem
            data-testid="workspace-label-color-filter-all"
            checked={activeColor === null}
            onCheckedChange={() => choose(activeColor)}
          >
            {t('workspaceCanvas.labelColorFilterAll')}
          </MenuCheckboxItem>
          {colors.map(color => (
            <MenuCheckboxItem
              key={color}
              data-testid={`workspace-label-color-filter-${color}`}
              icon={
                <span
                  className="workspace-label-color-menu__dot"
                  data-cove-label-color={color}
                  aria-hidden="true"
                />
              }
              checked={activeColor === color}
              onCheckedChange={() => choose(color)}
            >
              {t(`labelColors.${color}`)}
            </MenuCheckboxItem>
          ))}
        </ViewportMenuSurface>
      ) : null}
    </>
  )
}
