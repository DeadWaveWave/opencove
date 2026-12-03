/**
 * The only way to build text for a terminal that did not come from a PTY (banners, exit notices,
 * placeholders). A terminal does not convert line feeds (see `createTerminalParserOptions`), so a
 * bare LF would leave the cursor in its column. This turns every LF, with or without a CR before
 * it, into CR+LF. `localTerminalText.guard.spec.ts` refuses a bare `\n` written to a terminal
 * anywhere else.
 */
export function localTerminalText(text: string): string {
  return text.replace(/\r?\n/g, '\r\n')
}

/** The notice written after a session's last output. */
export function formatProcessExitNotice(exitCode: number | null | undefined): string {
  return localTerminalText(`\n[process exited with code ${exitCode}]\n`)
}
