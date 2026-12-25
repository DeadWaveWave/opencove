import React, { useEffect, useRef } from 'react'
import { AgentProviderIcon } from '@app/renderer/components/AgentProviderIcon'
import { Button } from '@app/renderer/components/ui/Button'
import { PixelGlyph } from '@app/renderer/components/ui/PixelGlyph'
import { useTranslation } from '@app/renderer/i18n'
import { AGENT_PROVIDER_LABEL, type AgentSettings } from '@contexts/settings/domain'
import { useCanvasCommands } from '../canvasCommands.context'
import { isCanvasFocusFree } from '../hooks/useShortcuts.scope'
import { useCanvasMenuShortcuts } from './useCanvasMenuShortcuts'

/** The rows lie on the canvas, and a right-click there means the canvas. */
function openCanvasMenu(event: React.MouseEvent<HTMLElement>): void {
  event.preventDefault()
  event.stopPropagation()
  event.currentTarget
    .closest('.workspace-canvas')
    ?.querySelector('.react-flow__pane')
    ?.dispatchEvent(new MouseEvent('contextmenu', event.nativeEvent))
}

/**
 * What an empty canvas offers: the windows it can hold, each with its shortcut. Only the rows take
 * the pointer, so the canvas around them still pans, selects and opens its menu.
 */
export function WorkspaceEmptyCanvas({
  agentSettings,
}: {
  agentSettings: AgentSettings
}): React.JSX.Element {
  const { t } = useTranslation()
  const { create } = useCanvasCommands()
  const shortcuts = useCanvasMenuShortcuts(agentSettings.keybindings)
  const ref = useRef<HTMLDivElement>(null)

  // The shortcuts shown here need the keyboard on the canvas, which nobody has clicked yet.
  useEffect(() => {
    const canvas = ref.current?.closest<HTMLElement>('.workspace-canvas')
    if (!canvas || !isCanvasFocusFree(canvas)) {
      return undefined
    }
    canvas.focus({ preventScroll: true })
    // A press gives it the focus anew, or a menu opened with the mouse would draw a focus ring.
    const release = () => canvas.blur()
    canvas.addEventListener('pointerdown', release, { capture: true, once: true })
    return () => canvas.removeEventListener('pointerdown', release, { capture: true })
  }, [])

  const rows = [
    {
      kind: 'agent',
      label: t('workspaceCanvas.actionBar.agent', {
        agent: AGENT_PROVIDER_LABEL[agentSettings.defaultProvider],
      }),
      icon: <AgentProviderIcon provider={agentSettings.defaultProvider} />,
      shortcut: shortcuts.createAgent,
    },
    {
      kind: 'terminal',
      label: t('workspaceCanvas.actionBar.terminal'),
      icon: <PixelGlyph name="terminal" />,
      shortcut: shortcuts.createTerminal,
    },
    {
      kind: 'note',
      label: t('workspaceCanvas.actionBar.note'),
      icon: <PixelGlyph name="note" />,
      shortcut: shortcuts.createNote,
    },
    {
      kind: 'task',
      label: t('workspaceCanvas.actionBar.task'),
      icon: <PixelGlyph name="task" />,
      shortcut: null,
    },
  ] as const

  return (
    <div ref={ref} className="workspace-empty-canvas" data-testid="workspace-empty-canvas">
      <div className="workspace-empty-canvas__rows">
        {rows.map(row => (
          <Button
            key={row.kind}
            variant="ghost"
            className="workspace-empty-canvas__row"
            data-testid={`workspace-empty-canvas-new-${row.kind}`}
            aria-keyshortcuts={row.shortcut?.ariaKeyShortcuts}
            onPointerDown={event => event.stopPropagation()}
            onContextMenu={openCanvasMenu}
            onClick={event => {
              event.stopPropagation()
              // The second click of a double-click must not make a second window.
              if (event.detail <= 1) {
                void create.atViewportCenter(row.kind)
              }
            }}
          >
            <span className="workspace-empty-canvas__icon" aria-hidden="true">
              {row.icon}
            </span>
            <span>{row.label}</span>
            {row.shortcut ? (
              <span className="workspace-empty-canvas__shortcut" aria-hidden="true">
                {row.shortcut.label}
              </span>
            ) : null}
          </Button>
        ))}
      </div>
      <p className="workspace-empty-canvas__hint">{t('emptyCanvas.hint')}</p>
    </div>
  )
}
