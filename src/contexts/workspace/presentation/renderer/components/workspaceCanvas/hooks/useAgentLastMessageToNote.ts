import { useCallback } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { readLastAgentMessageWithRetry } from '../../../utils/agentLastMessageApi'
import { resolveAgentTreatedActionContext } from '../../../utils/terminalAgentOverlay'
import type { ShowWorkspaceCanvasMessage } from '../types'

export function useWorkspaceCanvasAgentLastMessageCopy({
  onShowMessage,
}: {
  onShowMessage?: ShowWorkspaceCanvasMessage
}): (nodeId: string) => Promise<void> {
  const { t } = useTranslation()
  const readDocument = useReadCanvasDocument()

  return useCallback(
    async (nodeId: string): Promise<void> => {
      const node = readDocument().nodes.find(candidate => candidate.id === nodeId) ?? null
      const context = node ? resolveAgentTreatedActionContext(node) : null
      if (!context) {
        if (
          node?.data.kind === 'agent' &&
          node.data.agent &&
          (node.data.startedAt?.trim() ?? '').length === 0
        ) {
          onShowMessage?.(t('messages.agentLastMessageStartedAtMissing'), 'warning')
          return
        }
        onShowMessage?.(t('messages.agentLastMessageUnavailable'), 'warning')
        return
      }

      try {
        const message = await readLastAgentMessageWithRetry({
          sessionId: node?.data.kind === 'agent' ? node.data.sessionId || null : null,
          provider: context.provider,
          cwd: context.cwd,
          startedAt: context.startedAt,
          resumeSessionId: context.resumeSessionId,
        })

        if (message.length === 0) {
          onShowMessage?.(t('messages.agentLastMessageEmpty'), 'warning')
          return
        }

        if (typeof window.opencoveApi?.clipboard?.writeText !== 'function') {
          throw new Error(t('common.unknownError'))
        }

        await window.opencoveApi.clipboard.writeText(message)
        onShowMessage?.(t('messages.agentLastMessageCopied'))
      } catch (error) {
        const detail =
          error instanceof Error && error.message ? error.message : t('common.unknownError')
        onShowMessage?.(t('messages.agentLastMessageCopyFailed', { message: detail }), 'error')
      }
    },
    [onShowMessage, readDocument, t],
  )
}
