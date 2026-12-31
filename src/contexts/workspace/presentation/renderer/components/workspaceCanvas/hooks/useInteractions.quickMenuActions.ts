import { useCallback, useEffect, useRef } from 'react'
import { translate } from '@app/renderer/i18n'
import { toFailureMessage } from '@app/renderer/shell/utils/format'
import { resolvePaneNodeCreationAnchor } from './useInteractions.creationAnchor'
import type { QuickCommand, QuickPhrase } from '@contexts/settings/domain/agentSettings'
import {
  createNoteNodeAtFlowPosition,
  createTerminalNodeAtFlowPosition,
  createWebsiteNodeAtFlowPosition,
} from './useInteractions.paneNodeCreation'
import type { UseWorkspaceCanvasInteractionsParams } from './useInteractions.types'
import { useCanvasNodeWriter } from './useCanvasNodeWriter'
import {
  useCanvasDocumentCommands,
  useCanvasUiCommands,
  useReadCanvasDocument,
  useReadCanvasUi,
} from '../../../store/canvasStoreContext'

export function useWorkspaceCanvasQuickMenuActions(
  options: Pick<
    UseWorkspaceCanvasInteractionsParams,
    | 'workspaceId'
    | 'websiteWindowsEnabled'
    | 'standardWindowSizeBucket'
    | 'browserDefaultMode'
    | 'createWebsiteNode'
    | 'createNoteNode'
    | 'defaultTerminalProfileId'
    | 'terminalFontSize'
    | 'terminalDisplayMetrics'
    | 'workspacePath'
    | 'createNodeForSession'
    | 'onShowMessage'
  >,
): {
  runQuickCommand: (command: QuickCommand) => Promise<void>
  insertQuickPhrase: (phrase: QuickPhrase) => void
} {
  const ui = useCanvasUiCommands()
  const documentCommands = useCanvasDocumentCommands()
  const readDocument = useReadCanvasDocument()
  const readUi = useReadCanvasUi()
  const { updateCanvasDocument } = useCanvasNodeWriter()

  const {
    workspaceId,
    websiteWindowsEnabled,
    standardWindowSizeBucket,
    browserDefaultMode,
    createWebsiteNode,
    createNoteNode,
    defaultTerminalProfileId,
    terminalFontSize,
    terminalDisplayMetrics,
    workspacePath,
    createNodeForSession,
    onShowMessage,
  } = options

  const launchScopeRef = useRef({ active: true })
  useEffect(() => {
    const scope = { active: true }
    launchScopeRef.current = scope
    return () => {
      scope.active = false
    }
  }, [workspaceId])

  const runQuickCommand = useCallback(
    async (command: QuickCommand): Promise<void> => {
      const contextMenu = readUi().contextMenu
      if (!contextMenu || contextMenu.kind !== 'pane') {
        return
      }

      ui.closeContextMenu()

      const anchor = resolvePaneNodeCreationAnchor(contextMenu)

      if (command.kind === 'url') {
        if (!websiteWindowsEnabled) {
          return
        }

        createWebsiteNodeAtFlowPosition({
          workspaceId,
          anchor,
          standardWindowSizeBucket,
          browserDefaultMode,
          url: command.url,
          createWebsiteNode,
          readDocument,
          updateCanvasDocument,
        })

        return
      }

      if (command.command.trim().length === 0) {
        return
      }

      const launchScope = launchScopeRef.current
      const created = await createTerminalNodeAtFlowPosition({
        anchor,
        workspaceId,
        defaultTerminalProfileId,
        terminalFontSize,
        terminalDisplayMetrics,
        standardWindowSizeBucket,
        workspacePath,
        readDocument,
        updateCanvasDocument,
        updateSpaces: documentCommands.updateSpaces,
        createNodeForSession,
        onShowMessage,
        title: command.title,
      })

      if (!created || !launchScope.active) {
        return
      }

      try {
        // Control Surface spawns do not register the session with the Desktop PTY client.
        await window.opencoveApi.pty.attach({ sessionId: created.sessionId })
        if (
          !launchScope.active ||
          !readDocument().nodes.some(
            node => node.id === created.nodeId && node.data.sessionId === created.sessionId,
          )
        ) {
          return
        }
        const data = command.command.replace(/\r?\n/g, '\r')
        await window.opencoveApi.pty.write({
          sessionId: created.sessionId,
          data: data.endsWith('\r') ? data : `${data}\r`,
        })
      } catch (error) {
        if (launchScope.active) {
          onShowMessage?.(
            toFailureMessage(error, message =>
              translate('messages.terminalLaunchFailed', { message }),
            ),
            'error',
          )
        }
      }
    },
    [
      createNodeForSession,
      createWebsiteNode,
      defaultTerminalProfileId,
      documentCommands,
      terminalFontSize,
      terminalDisplayMetrics,
      onShowMessage,
      readDocument,
      readUi,
      ui,
      standardWindowSizeBucket,
      browserDefaultMode,
      updateCanvasDocument,
      websiteWindowsEnabled,
      workspacePath,
      workspaceId,
    ],
  )

  const insertQuickPhrase = useCallback(
    (phrase: QuickPhrase): void => {
      const contextMenu = readUi().contextMenu
      if (contextMenu?.kind === 'pane') {
        ui.closeContextMenu()

        createNoteNodeAtFlowPosition({
          workspaceId,
          anchor: resolvePaneNodeCreationAnchor(contextMenu),
          standardWindowSizeBucket,
          createNoteNode: (anchor, placementOptions) =>
            createNoteNode(anchor, {
              ...placementOptions,
              initialText: phrase.content,
            }),
          readDocument,
          updateCanvasDocument,
        })
        return
      }

      const text = phrase.content
      const writeText = window.opencoveApi?.clipboard?.writeText
      if (typeof writeText === 'function') {
        void writeText(text)
        return
      }

      try {
        const clipboard =
          typeof navigator === 'undefined' ? null : (navigator as Navigator).clipboard
        if (clipboard && typeof clipboard.writeText === 'function') {
          void clipboard.writeText(text)
        }
      } catch {
        // ignore clipboard failures
      }
    },
    [
      workspaceId,
      createNoteNode,
      readDocument,
      readUi,
      ui,
      standardWindowSizeBucket,
      updateCanvasDocument,
    ],
  )

  return { runQuickCommand, insertQuickPhrase }
}
