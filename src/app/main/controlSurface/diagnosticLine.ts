/** One diagnostic line on stderr, which the main process and the Worker keep in their logs. */
export function writeDiagnosticLine(label: string, fields: object): void {
  try {
    process.stderr.write(`[opencove] ${label} ${JSON.stringify(fields)}\n`)
  } catch {
    // A closed stderr must not replace the error being described.
  }
}
