import React from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { MenuItem } from '@app/renderer/components/ui/Menu'
import { Tooltip } from '@app/renderer/components/ui/Tooltip'
import { ExtensionIcon } from '@app/renderer/components/ui/pixelIcons'
import { ViewportMenuSurface } from '@app/renderer/components/ViewportMenuSurface'
import { useTranslation } from '@app/renderer/i18n'
import type { CreateTool } from './WorkspaceCanvasActionBar'

/** The create tools of plugins as one menu, once there are too many for a button each. */
export function WorkspaceCanvasPluginTools({
  tools,
  tooltipSide,
  onOpen,
  onCreate,
}: {
  tools: readonly CreateTool[]
  tooltipSide: 'top' | 'bottom'
  onOpen: () => void
  onCreate: (kind: CreateTool['kind']) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const [anchor, setAnchor] = React.useState<{ x: number; y: number } | null>(null)
  const label = t('workspaceCanvas.actionBar.plugins')
  return (
    <>
      <Tooltip content={label} describe={false} side={tooltipSide}>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="sm"
          className="workspace-canvas__action-bar-button"
          data-testid="workspace-canvas-action-bar-plugins"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={anchor !== null}
          tabIndex={-1}
          onClick={event => {
            if (anchor) {
              setAnchor(null)
              return
            }
            onOpen()
            const rect = event.currentTarget.getBoundingClientRect()
            setAnchor({
              x: rect.left,
              y: tooltipSide === 'bottom' ? rect.bottom + 6 : rect.top - 6,
            })
          }}
        >
          <ExtensionIcon />
        </Button>
      </Tooltip>
      {anchor ? (
        <ViewportMenuSurface
          open
          role="menu"
          mobileTitle={label}
          aria-label={label}
          className="workspace-context-menu"
          placement={{
            type: 'point',
            point: anchor,
            estimatedSize: { width: 200, height: tools.length * 28 + 12 },
            alignY: tooltipSide === 'bottom' ? 'start' : 'end',
          }}
          onDismiss={() => setAnchor(null)}
          dismissOnEscape
          dismissOnPointerDownOutside
          dismissIgnoreRefs={[triggerRef]}
        >
          {tools.map(tool => (
            <MenuItem
              key={tool.kind}
              icon={tool.icon}
              data-testid={`workspace-canvas-action-bar-new-${tool.kind}`}
              onClick={() => {
                setAnchor(null)
                onCreate(tool.kind)
              }}
            >
              {tool.label}
            </MenuItem>
          ))}
        </ViewportMenuSurface>
      ) : null}
    </>
  )
}
