/**
 * One diagnostic line on stderr. A managed SSH Worker keeps it in `managed-worker.log`; Desktop
 * passes the line of its local Worker on to its own stderr and writes it to no log file.
 */
export function writeDiagnosticLine(label: string, fields: object): void {
  try {
    process.stderr.write(`[opencove] ${label} ${JSON.stringify(fields)}\n`)
  } catch {
    // The line must not replace the error being described. A reader that is gone does not throw
    // here: Node reports it as an event, see `surviveLostOutputReader`.
  }
}
