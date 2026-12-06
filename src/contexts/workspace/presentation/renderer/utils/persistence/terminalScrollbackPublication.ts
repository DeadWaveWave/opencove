import { isLiveSessionId } from '@shared/contracts/nodeKindDescriptors'
import {
  createLegacyTerminalScrollbackWriter,
  type LegacyScrollbackWrite,
} from './legacyTerminalScrollbackWriter'
import { scheduleNodeScrollbackWrite } from './scrollbackSchedule'
import { createWorkerCapabilitiesReader, readWorkerConnectionKey } from '../workerCapabilitiesApi'

// @compat terminal-scrollback-renderer-writer
type Gate = { connection: unknown; writer: ReturnType<typeof createLegacyTerminalScrollbackWriter> }
let gate: Gate | null = null

/** One answer per Control Surface connection; a different connection asks again. */
function currentWriter(): Gate['writer'] {
  const connection = readWorkerConnectionKey()
  if (!gate || gate.connection !== connection) {
    gate = {
      connection,
      // @compat terminal-scrollback-renderer-writer
      writer: createLegacyTerminalScrollbackWriter({
        readCapabilities: createWorkerCapabilitiesReader(),
      }),
    }
  }
  return gate.writer
}

/** The Worker connection was lost or recovered: the next publish asks the Worker again. */
export function resetTerminalScrollbackCapability(): void {
  gate?.writer.reset()
  gate = null
}

/**
 * The renderer's one path for a terminal's rolling buffer to the Worker (#919). A node without a
 * live session has no Worker session to checkpoint, so it uploads as before. A session-bound node
 * uploads only through the gated writer, and only when the connected Worker cannot checkpoint it.
 */
export function publishTerminalScrollback(input: {
  nodeId: string
  sessionId: string | null | undefined
  scrollback: string | null
  // @compat terminal-scrollback-renderer-writer
  options?: LegacyScrollbackWrite['options']
}): void {
  if (!isLiveSessionId(input.sessionId)) {
    scheduleNodeScrollbackWrite(input.nodeId, input.scrollback, input.options)
    return
  }
  // @compat terminal-scrollback-renderer-writer
  void currentWriter().publish({
    nodeId: input.nodeId,
    scrollback: input.scrollback,
    options: input.options,
  })
}
