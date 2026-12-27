import type { TerminalHostPorts } from '../../application/ports/TerminalHostPorts'
import { resolveDefaultShell } from '../../../../platform/process/pty/defaultShell'
import { TerminalProfileResolver } from '../../../../platform/terminal/TerminalProfileResolver'
import { TerminalPresentationSession } from '../../../../platform/terminal/presentation/TerminalPresentationSession'

export function createTerminalHostPorts(): TerminalHostPorts {
  return {
    createPresentationMirror: ({ sessionId }) => new TerminalPresentationSession({ sessionId }),
    profiles: new TerminalProfileResolver(),
    resolveDefaultShell,
  }
}
