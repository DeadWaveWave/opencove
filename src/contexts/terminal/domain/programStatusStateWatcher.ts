import type { TerminalSessionState } from '../../../shared/contracts/dto'
import {
  ProgramStatusScanner,
  type ProgramStatusReport,
} from '../../../shared/terminal/programStatusOsc7501'

interface ProgramStatusStateWatcherOptions {
  sessionId: string
  /** Only root reports from this program are accepted; other programs cannot impersonate it. */
  app: string
  onState: (sessionId: string, state: TerminalSessionState) => void
}

/** Maps the root OSC 7501 record onto the agent run state. `clear` and unknowns change nothing. */
export function resolveProgramStatusState(
  report: ProgramStatusReport,
): TerminalSessionState | null {
  switch (report.state) {
    case 'working':
      return 'working'
    case 'blocked':
      return 'waiting'
    case 'idle':
    case 'done':
    case 'error':
      return 'standby'
    case 'clear':
      return null
  }
}

/**
 * Observes one PTY's own output. The program pushes every transition, so there is no lease or
 * polling: silence keeps the last reported state until the process exits.
 */
export class ProgramStatusStateWatcher {
  private readonly scanner = new ProgramStatusScanner()
  private lastState: TerminalSessionState | null = null
  private started = false
  private disposed = false

  constructor(private readonly options: ProgramStatusStateWatcherOptions) {}

  start(): void {
    this.started = true
  }

  noteOutput(data: string): void {
    if (!this.started || this.disposed || data.length === 0) {
      return
    }
    for (const report of this.scanner.feed(data)) {
      if (report.id !== null || report.app !== this.options.app) {
        continue
      }
      const state = resolveProgramStatusState(report)
      if (!state || state === this.lastState) {
        continue
      }
      this.lastState = state
      this.options.onState(this.options.sessionId, state)
    }
  }

  dispose(): void {
    this.disposed = true
    this.scanner.reset()
  }
}
