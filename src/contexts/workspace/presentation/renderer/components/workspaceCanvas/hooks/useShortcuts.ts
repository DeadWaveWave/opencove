import { useEffect, useMemo } from 'react'
import type {
  KeybindingOverrides,
  WorkspaceCanvasCommandId,
} from '@contexts/settings/domain/keybindings'
import {
  WORKSPACE_CANVAS_COMMAND_IDS,
  createChordToCommandMap,
  isSupportedKeybindingChord,
  serializeKeyChord,
  toKeyChord,
} from '@contexts/settings/domain/keybindings'
import { useReadCanvasDocument } from '../../../store/canvasStoreContext'
import type { CanvasCameraCommands } from '../canvasCommands'
import { isTerminalDomTarget } from '../domTargets'
import type { SpatialNavigationDirection } from './spatialNavigation'
import { resolveCycledSpaceId, resolveIdleSpaceIds } from './useShortcuts.helpers'
import { ownsCanvasAgentShortcut } from './useShortcuts.scope'

/**
 * Commands that only move you around. They work while you type in a terminal or a note, which is
 * where you are when you want to look elsewhere; their chords mean nothing to a shell.
 */
const MOVES_AROUND_PATTERN = /^workspaceCanvas\.(?:navigate(?:Node|Space)|camera|zoomTo)/

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  if (target.isContentEditable || target.closest('[contenteditable="true"]')) {
    return true
  }

  const { tagName } = target
  return tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT'
}

export function useWorkspaceCanvasShortcuts({
  enabled,
  platform,
  keybindings,
  disableWhenTerminalFocused,
  activeSpaceId,
  canvasRef,
  createSpace,
  createNoteAtViewportCenter,
  createTerminalAtViewportCenter,
  createAgentAtViewportCenter,
  activateSpace,
  navigateNode,
  navigateSpace,
  camera,
}: {
  enabled: boolean
  platform: string | undefined
  keybindings: KeybindingOverrides
  disableWhenTerminalFocused: boolean
  activeSpaceId: string | null
  canvasRef: React.RefObject<HTMLDivElement | null>
  createSpace: () => void
  createNoteAtViewportCenter: () => void
  createTerminalAtViewportCenter: () => Promise<void>
  createAgentAtViewportCenter: () => Promise<void>
  activateSpace: (spaceId: string) => void
  navigateNode: (direction: SpatialNavigationDirection) => void
  navigateSpace: (direction: SpatialNavigationDirection) => void
  camera: CanvasCameraCommands
}): void {
  const readDocument = useReadCanvasDocument()
  const chordToCommand = useMemo(
    () =>
      createChordToCommandMap({
        platform,
        overrides: keybindings,
        commandIds: WORKSPACE_CANVAS_COMMAND_IDS,
      }) as Map<string, WorkspaceCanvasCommandId>,
    [keybindings, platform],
  )

  useEffect(() => {
    if (!enabled) {
      return
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.repeat) {
        return
      }

      const chord = toKeyChord(event)
      if (!isSupportedKeybindingChord(chord)) {
        return
      }

      const commandId = chordToCommand.get(serializeKeyChord(chord))
      if (!commandId) {
        return
      }

      if (
        commandId === 'workspaceCanvas.createAgent' &&
        (event.defaultPrevented ||
          event.keyCode === 229 ||
          !ownsCanvasAgentShortcut(canvasRef.current, event))
      ) {
        return
      }

      const movesAround = MOVES_AROUND_PATTERN.test(commandId)

      if (!movesAround && isEditableKeyboardTarget(event.target)) {
        return
      }

      if (!movesAround && disableWhenTerminalFocused && isTerminalDomTarget(event.target)) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      switch (commandId) {
        case 'workspaceCanvas.createSpace':
          createSpace()
          return
        case 'workspaceCanvas.createNote':
          createNoteAtViewportCenter()
          return
        case 'workspaceCanvas.createTerminal':
          void createTerminalAtViewportCenter()
          return
        case 'workspaceCanvas.createAgent':
          void createAgentAtViewportCenter()
          return
        case 'workspaceCanvas.zoomToFit':
          camera.zoomToFit()
          return
        case 'workspaceCanvas.zoomToSelection':
          camera.zoomToSelection()
          return
        case 'workspaceCanvas.cameraBack':
          camera.back()
          return
        case 'workspaceCanvas.cameraForward':
          camera.forward()
          return
        case 'workspaceCanvas.navigateNodeLeft':
          navigateNode('left')
          return
        case 'workspaceCanvas.navigateNodeRight':
          navigateNode('right')
          return
        case 'workspaceCanvas.navigateNodeUp':
          navigateNode('up')
          return
        case 'workspaceCanvas.navigateNodeDown':
          navigateNode('down')
          return
        case 'workspaceCanvas.navigateSpaceLeft':
          navigateSpace('left')
          return
        case 'workspaceCanvas.navigateSpaceRight':
          navigateSpace('right')
          return
        case 'workspaceCanvas.navigateSpaceUp':
          navigateSpace('up')
          return
        case 'workspaceCanvas.navigateSpaceDown':
          navigateSpace('down')
          return
        case 'workspaceCanvas.cycleSpacesForward':
        case 'workspaceCanvas.cycleSpacesBackward':
        case 'workspaceCanvas.cycleIdleSpacesForward':
        case 'workspaceCanvas.cycleIdleSpacesBackward': {
          // The Spaces and the nodes as the store holds them when the key is pressed.
          const canvasDocument = readDocument()
          const topLevelSpaces = canvasDocument.spaces.filter(space => !space.parentSpaceId)
          const nextSpaceId = resolveCycledSpaceId({
            direction:
              commandId === 'workspaceCanvas.cycleSpacesForward' ||
              commandId === 'workspaceCanvas.cycleIdleSpacesForward'
                ? 'next'
                : 'previous',
            activeSpaceId,
            spaceIds:
              commandId === 'workspaceCanvas.cycleIdleSpacesForward' ||
              commandId === 'workspaceCanvas.cycleIdleSpacesBackward'
                ? resolveIdleSpaceIds({ spaces: topLevelSpaces, nodes: canvasDocument.nodes })
                : topLevelSpaces.map(space => space.id),
          })

          if (!nextSpaceId) {
            return
          }

          activateSpace(nextSpaceId)
          return
        }
        default: {
          const _exhaustive: never = commandId
          return _exhaustive
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown, { capture: true })
    return () => {
      document.removeEventListener('keydown', handleKeyDown, { capture: true })
    }
  }, [
    activeSpaceId,
    activateSpace,
    createNoteAtViewportCenter,
    createSpace,
    createTerminalAtViewportCenter,
    createAgentAtViewportCenter,
    camera,
    canvasRef,
    disableWhenTerminalFocused,
    enabled,
    keybindings,
    navigateNode,
    navigateSpace,
    readDocument,
    chordToCommand,
  ])
}
