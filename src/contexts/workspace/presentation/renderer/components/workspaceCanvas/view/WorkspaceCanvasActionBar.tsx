import React from 'react'
import { createPortal } from 'react-dom'
import { useAppState } from '@app/renderer/appStatePort/appStatePort'
import { AgentProviderIcon } from '@app/renderer/components/AgentProviderIcon'
import { Button } from '@app/renderer/components/ui/Button'
import { classNames } from '@app/renderer/components/ui/classNames'
import type { MenuItemShortcut } from '@app/renderer/components/ui/Menu'
import { PixelGlyph } from '@app/renderer/components/ui/PixelGlyph'
import { Tooltip } from '@app/renderer/components/ui/Tooltip'
import { useTranslation } from '@app/renderer/i18n'
import { useShellSlot } from '@app/renderer/shell/shellSlots'
import { PluginIcon } from '@contexts/plugins/presentation/renderer/PluginIcon'
import { useLocalPluginContributions } from '@contexts/plugins/presentation/renderer/useLocalPluginContributions'
import { AGENT_PROVIDER_LABEL } from '@contexts/settings/domain'
import type { AgentNodeData } from '../../../types'
import { useCanvasCommands } from '../canvasCommands.context'
import { useCanvasMenuShortcuts } from './useCanvasMenuShortcuts'
import { WorkspaceCanvasPluginTools } from './WorkspaceCanvasPluginTools'
import { WorkspaceCanvasToolTip } from './WorkspaceCanvasToolTip'

export type WorkspaceCanvasActionKind =
  | 'agent'
  | 'terminal'
  | 'note'
  | 'task'
  | 'website'
  | 'space'
  | `plugin:${string}`

interface WorkspaceCanvasActionBarProps {
  canvasRef: React.RefObject<HTMLDivElement | null>
  defaultAgentProvider: AgentNodeData['provider']
}

export interface CreateTool {
  kind: WorkspaceCanvasActionKind
  label: string
  hint: string
  icon: React.ReactNode
  shortcut?: MenuItemShortcut | null
}

interface ToolDrag {
  kind: WorkspaceCanvasActionKind
  pointerId: number
  startX: number
  startY: number
  clientX: number
  clientY: number
  moved: boolean
}

const DRAG_THRESHOLD = 6
/** Plugins past this many share one menu, so the tools keep their width. */
const INLINE_PLUGIN_LIMIT = 3

const BUTTON_SELECTOR = '.workspace-canvas__action-bar-button'

/** Whether the pointer has gone far enough to be dragging the tool, now or before. */
function hasLeftPress(drag: ToolDrag, { clientX, clientY }: React.PointerEvent): boolean {
  return drag.moved || Math.hypot(clientX - drag.startX, clientY - drag.startY) >= DRAG_THRESHOLD
}

/** Whether a screen point shows the canvas itself, not a bar or a panel in front of it. */
function isCanvasPoint(canvas: HTMLElement | null, x: number, y: number): boolean {
  const hit = canvas ? document.elementFromPoint(x, y) : null
  return hit !== null && canvas !== null && canvas.contains(hit)
}

/**
 * The create tools: press one to create at the centre of the view, or drag it onto the canvas to
 * create where it is dropped. They sit in the top bar, or float at the bottom of the canvas while
 * the shell has no place for them.
 */
export function WorkspaceCanvasActionBar({
  canvasRef,
  defaultAgentProvider,
}: WorkspaceCanvasActionBarProps): React.JSX.Element {
  const { t } = useTranslation()
  const { atViewportCenter, atPoint, clearTransientUi, resolveDropTargetLabel } =
    useCanvasCommands().create
  const plugins = useLocalPluginContributions('actionBar')
  const shortcuts = useCanvasMenuShortcuts(useAppState(state => state.agentSettings.keybindings))
  const hasWebsiteWindows = useAppState(state => state.agentSettings.websiteWindowPolicy.enabled)
  const slot = useShellSlot('canvas-tools')
  const [drag, setDrag] = React.useState<ToolDrag | null>(null)
  const [tabStop, setTabStop] = React.useState<WorkspaceCanvasActionKind>('agent')

  const isDragging = drag !== null
  React.useEffect(() => {
    if (!isDragging) {
      return
    }
    const cancel = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setDrag(null)
      }
    }
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  }, [isDragging])

  const placeHint = t('workspaceCanvas.actionBar.placeHint')
  const tools: CreateTool[] = [
    {
      kind: 'agent',
      label: t('workspaceCanvas.actionBar.agent', {
        agent: AGENT_PROVIDER_LABEL[defaultAgentProvider],
      }),
      hint: placeHint,
      icon: <AgentProviderIcon provider={defaultAgentProvider} />,
      shortcut: shortcuts.createAgent,
    },
    {
      kind: 'terminal',
      label: t('workspaceCanvas.actionBar.terminal'),
      hint: placeHint,
      icon: <PixelGlyph name="terminal" />,
      shortcut: shortcuts.createTerminal,
    },
    {
      kind: 'note',
      label: t('workspaceCanvas.actionBar.note'),
      hint: placeHint,
      icon: <PixelGlyph name="note" />,
      shortcut: shortcuts.createNote,
    },
    {
      kind: 'task',
      label: t('workspaceCanvas.actionBar.task'),
      hint: placeHint,
      icon: <PixelGlyph name="task" />,
    },
    // An experiment that starts off; until it is turned on, the tool would create nothing.
    ...(hasWebsiteWindows
      ? [
          {
            kind: 'website' as const,
            label: t('workspaceCanvas.actionBar.website'),
            hint: placeHint,
            icon: <PixelGlyph name="website" />,
          },
        ]
      : []),
    {
      kind: 'space',
      label: t('workspaceCanvas.actionBar.space'),
      hint: t('workspaceCanvas.actionBar.spaceHint'),
      icon: <PixelGlyph name="space" />,
      shortcut: shortcuts.createSpace,
    },
  ]
  const pluginTools: CreateTool[] = plugins.map(plugin => ({
    kind: `plugin:${plugin.id}`,
    label: plugin.displayName,
    hint: plugin.description || placeHint,
    icon: <PluginIcon pluginId={plugin.id} />,
  }))
  const foldPlugins = pluginTools.length > INLINE_PLUGIN_LIMIT
  if (!foldPlugins) {
    tools.push(...pluginTools)
  }
  // A plugin that goes away must not take the only tab stop with it.
  const tabStopKind = tools.some(tool => tool.kind === tabStop) ? tabStop : 'agent'

  const finishDrag = (event: React.PointerEvent): void => {
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    setDrag(null)
    // The last move may come in the same task as the release, before it is rendered.
    if (!hasLeftPress(drag, event)) {
      void atViewportCenter(drag.kind)
    } else if (isCanvasPoint(canvasRef.current, event.clientX, event.clientY)) {
      void atPoint(drag.kind, { x: event.clientX, y: event.clientY })
    }
  }

  const moveFocus = (event: React.KeyboardEvent<HTMLElement>): void => {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>(BUTTON_SELECTOR)]
    const index = buttons.findIndex(button => button === document.activeElement)
    const next = {
      ArrowRight: (index + 1) % buttons.length,
      ArrowLeft: (index - 1 + buttons.length) % buttons.length,
      Home: 0,
      End: buttons.length - 1,
    }[event.key]
    if (next === undefined || index < 0) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    buttons[next]?.focus()
  }

  const dragged = drag?.moved ? tools.find(tool => tool.kind === drag.kind) : undefined
  const canvasRect =
    drag && dragged && isCanvasPoint(canvasRef.current, drag.clientX, drag.clientY)
      ? canvasRef.current?.getBoundingClientRect()
      : undefined

  const bar = (
    <div
      className={classNames(
        'workspace-canvas__action-bar',
        slot ? 'workspace-canvas__action-bar--docked' : 'workspace-canvas-slab',
      )}
      data-testid="workspace-canvas-action-bar"
      data-cove-action-bar-dragging={drag?.moved ? 'true' : undefined}
      role="toolbar"
      aria-label={t('workspaceCanvas.actionBar.title')}
      onKeyDown={moveFocus}
    >
      {tools.map(tool => (
        <Tooltip
          key={tool.kind}
          side={slot ? 'bottom' : 'top'}
          content={
            <WorkspaceCanvasToolTip name={tool.label} shortcut={tool.shortcut} hint={tool.hint} />
          }
        >
          <Button
            variant="ghost"
            size="sm"
            className="workspace-canvas__action-bar-button"
            data-testid={`workspace-canvas-action-bar-new-${tool.kind}`}
            data-active={drag?.kind === tool.kind ? '' : undefined}
            aria-label={tool.label}
            aria-keyshortcuts={tool.shortcut?.ariaKeyShortcuts}
            tabIndex={tool.kind === tabStopKind ? 0 : -1}
            onFocus={() => setTabStop(tool.kind)}
            onPointerDown={event => {
              if (event.button !== 0) {
                return
              }
              // Keep the focus where the person was working until the new window takes it.
              event.preventDefault()
              clearTransientUi()
              event.currentTarget.setPointerCapture?.(event.pointerId)
              setDrag({
                kind: tool.kind,
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                clientX: event.clientX,
                clientY: event.clientY,
                moved: false,
              })
            }}
            onPointerMove={event => {
              const { clientX, clientY } = event
              setDrag(current =>
                current?.pointerId === event.pointerId
                  ? { ...current, clientX, clientY, moved: hasLeftPress(current, event) }
                  : current,
              )
            }}
            onPointerUp={finishDrag}
            onPointerCancel={() => setDrag(null)}
            onClick={event => {
              // The pointer creates on release; a click without one comes from assistive technology.
              if (event.detail === 0) {
                void atViewportCenter(tool.kind)
              }
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                void atViewportCenter(tool.kind)
              }
            }}
          >
            {tool.icon}
          </Button>
        </Tooltip>
      ))}
      {foldPlugins ? (
        <WorkspaceCanvasPluginTools
          tools={pluginTools}
          tooltipSide={slot ? 'bottom' : 'top'}
          onOpen={clearTransientUi}
          onCreate={kind => void atViewportCenter(kind)}
        />
      ) : null}
    </div>
  )

  return (
    <>
      {slot ? createPortal(bar, slot) : bar}
      {drag && dragged && canvasRect ? (
        <div
          className="workspace-canvas-drop-preview workspace-canvas-slab"
          data-testid="workspace-canvas-action-bar-drop-preview"
          style={{ left: drag.clientX - canvasRect.left, top: drag.clientY - canvasRect.top }}
          aria-hidden="true"
        >
          {dragged.icon}
          <span className="workspace-canvas-drop-preview__target">
            {resolveDropTargetLabel({ x: drag.clientX, y: drag.clientY }) ??
              t('workspaceCanvas.actionBar.targetCanvas')}
          </span>
        </div>
      ) : null}
    </>
  )
}
