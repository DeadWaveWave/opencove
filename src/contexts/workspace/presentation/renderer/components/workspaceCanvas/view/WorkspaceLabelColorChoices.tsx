import React from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { MenuItem, MenuSeparator } from '@app/renderer/components/ui/Menu'
import { Tooltip } from '@app/renderer/components/ui/Tooltip'
import { useTranslation } from '@app/renderer/i18n'
import { LABEL_COLORS, type NodeLabelColorOverride } from '@shared/types/labelColor'

/** The label colours a window or a Space can take, as the content of a menu. */
export function WorkspaceLabelColorChoices({
  canInherit = true,
  onChoose,
}: {
  /** A window has a default to go back to; a Space has a colour or none. */
  canInherit?: boolean
  onChoose: (override: NodeLabelColorOverride) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <>
      {canInherit ? (
        <MenuItem
          icon={
            <span className="workspace-label-color-menu__dot workspace-label-color-menu__dot--auto" />
          }
          data-testid="workspace-selection-label-color-auto-inherit"
          onClick={() => onChoose(null)}
        >
          {t('labelColors.autoInherit')}
        </MenuItem>
      ) : null}
      <MenuItem
        icon={
          <span className="workspace-label-color-menu__dot workspace-label-color-menu__dot--none" />
        }
        data-testid="workspace-selection-label-color-none"
        onClick={() => onChoose('none')}
      >
        {t('labelColors.none')}
      </MenuItem>
      <MenuSeparator />
      <div
        className="workspace-label-color-menu__swatches"
        role="group"
        aria-label={t('labelColors.title')}
      >
        {LABEL_COLORS.map(color => (
          <Tooltip key={color} content={t(`labelColors.${color}`)} describe={false}>
            <Button
              variant="ghost"
              size="sm"
              className="workspace-label-color-menu__swatch"
              data-testid={`workspace-selection-label-color-${color}`}
              aria-label={t(`labelColors.${color}`)}
              onClick={() => onChoose(color)}
            >
              <span
                className="workspace-label-color-menu__dot"
                data-cove-label-color={color}
                aria-hidden="true"
              />
            </Button>
          </Tooltip>
        ))}
      </div>
    </>
  )
}
