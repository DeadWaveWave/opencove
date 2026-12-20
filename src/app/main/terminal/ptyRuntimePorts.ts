import type { AgentSessionObservation } from '../../../contexts/agent/application'
import { createAgentSessionObservation } from '../../../contexts/agent/infrastructure'
import type { TerminalHostPorts } from '../../../contexts/terminal/application'
import { createTerminalHostPorts } from '../../../contexts/terminal/infrastructure'

/** The machine services and agent observation Main's local PTY runtime is built with. */
export function createPtyRuntimePorts(): {
  host: TerminalHostPorts
  sessionObservation: AgentSessionObservation
} {
  return {
    host: createTerminalHostPorts(),
    sessionObservation: createAgentSessionObservation(),
  }
}
