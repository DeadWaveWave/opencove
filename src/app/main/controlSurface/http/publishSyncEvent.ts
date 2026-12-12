import type { ServerResponse } from 'node:http'
import { writeSseEvent, type SyncEventPayload } from './syncSse'

/**
 * Event streams whose client cannot answer a window intent (website.liveView.ack and
 * agent.reload.claim are internal, so a session grant's stream never answers). They still
 * receive every event but are not counted as delivered: a request that waits for answers must
 * not wait for them.
 */
const clientsThatCannotAnswer = new WeakSet<ServerResponse>()

export function markSyncClientCannotAnswer(client: ServerResponse): void {
  clientsThatCannotAnswer.add(client)
}

export function publishSyncEvent(options: {
  syncClients: Set<ServerResponse>
  syncEventBuffer: SyncEventPayload[]
  maxBufferSize: number
  payload: SyncEventPayload
  desktopSink?: (payload: SyncEventPayload) => number
}): number {
  options.syncEventBuffer.push(options.payload)
  if (options.syncEventBuffer.length > options.maxBufferSize) {
    options.syncEventBuffer.splice(0, options.syncEventBuffer.length - options.maxBufferSize)
  }

  return publishLiveSyncEvent(options)
}

/** Returns how many clients that can answer a window intent received the event. */
export function publishLiveSyncEvent(options: {
  syncClients: Set<ServerResponse>
  payload: SyncEventPayload
  desktopSink?: (payload: SyncEventPayload) => number
}): number {
  let deliveredCount = 0
  try {
    deliveredCount = options.desktopSink?.(options.payload) ?? 0
  } catch {
    // A closed Desktop window must not interrupt SSE delivery or a committed write.
  }

  for (const client of options.syncClients) {
    try {
      writeSseEvent(client, options.payload)
      if (!clientsThatCannotAnswer.has(client)) {
        deliveredCount += 1
      }
    } catch {
      try {
        client.end()
      } catch {
        // ignore
      }

      options.syncClients.delete(client)
    }
  }

  return deliveredCount
}
