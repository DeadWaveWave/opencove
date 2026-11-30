import { join } from 'node:path'
import type { AgentRunDegradationSink } from '../../../../contexts/agent/application'
import { appendBoundedRuntimeDiagnosticsLine } from '../../../../platform/persistence/runtimeDiagnosticsFile'

/** Shared Worker/main diagnostics file; always on, bounded, and content-free. */
export function createAgentRunDiagnosticSink(root?: string): AgentRunDegradationSink {
  return details => {
    if (!root) {
      return
    }
    appendBoundedRuntimeDiagnosticsLine(
      join(root, 'logs', 'runtime-diagnostics.log'),
      JSON.stringify({
        ts: new Date().toISOString(),
        source: 'agent-run-state',
        level: 'info',
        event: 'agent-run-degraded',
        details: {
          reason: details.reason,
          provider: details.provider,
          sessionId: details.sessionId,
        },
      }),
    )
  }
}
