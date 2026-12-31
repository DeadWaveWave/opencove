import { randomUUID } from 'node:crypto'
import type {
  ResizeTerminalInput,
  TerminalGeometryAuthority,
  TerminalGeometryCommitResult,
} from '../../../../shared/contracts/dto'
import { createRemoteGeometryAckCoordinator } from './remoteGeometryAckCoordinator'
import { TERMINAL_GEOMETRY_ACK_TIMEOUT_MS } from '../../../../shared/runtime/terminalGeometryTimeouts'

export type RemotePtyRuntimeGeometryCoordinator = {
  handleResizeResult: (result: TerminalGeometryCommitResult) => void
  resize: (input: {
    request: ResizeTerminalInput
    authority: TerminalGeometryAuthority | null
    timeoutMs: number
    send: (payload: unknown) => Promise<void>
  }) => Promise<TerminalGeometryCommitResult>
  rejectAll: (error: Error) => void
}

export function createRemotePtyRuntimeGeometryCoordinator(): RemotePtyRuntimeGeometryCoordinator {
  const acknowledgements = createRemoteGeometryAckCoordinator()

  return {
    handleResizeResult: result => {
      acknowledgements.resolveResult(result)
    },
    resize: async ({ request, authority, timeoutMs, send }) => {
      const operationId = request.operationId?.trim() || randomUUID()
      const resultPromise = acknowledgements.waitForResult({
        sessionId: request.sessionId,
        operationId,
        timeoutMs: Math.max(timeoutMs, TERMINAL_GEOMETRY_ACK_TIMEOUT_MS),
        timeoutMessage: `Timed out waiting for terminal geometry ACK: ${request.sessionId}`,
      })

      try {
        await send({
          type: 'resize',
          sessionId: request.sessionId,
          cols: request.cols,
          rows: request.rows,
          reason: request.reason,
          operationId,
          ...(request.baseGeometryRevision !== undefined
            ? { baseGeometryRevision: request.baseGeometryRevision }
            : {}),
          ...(authority ? { authorityEpoch: authority.epoch } : {}),
        })
      } catch (error) {
        acknowledgements.rejectOperation(
          request.sessionId,
          operationId,
          error instanceof Error ? error : new Error(String(error)),
        )
      }
      return await resultPromise
    },
    rejectAll: error => {
      acknowledgements.rejectAll(error)
    },
  }
}
