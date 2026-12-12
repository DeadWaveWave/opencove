/** Characters a word may carry unquoted: the same in every shell `next` is pasted into. */
const BARE_WORD = /^[a-zA-Z0-9_.,:/=-]+$/

/**
 * Characters that are special inside double quotes in some shell (sh/bash/zsh/fish: `"` `$` `` ` ``
 * `\`; cmd: `%` `!`; PowerShell also takes U+201C-U+201E as double quotes), plus CR and LF.
 */
export const DOUBLE_QUOTE_SPECIAL = /["$`\\%!\r\n“”„]/

/**
 * The canonical quoting of one command word, for every `next` (CLI and Worker). It is POSIX shell
 * syntax that sh, bash, zsh and fish all read as the same value, and the CLI renders it for the
 * caller's shell (`shellCommand.ts`):
 * - `@self` → `"@self"` (PowerShell would read a bare `@self` as splatting);
 * - safe characters only → bare;
 * - no apostrophe → `'value'`;
 * - an apostrophe and nothing special in double quotes → `"value"` (the same in sh, bash, zsh,
 *   fish, PowerShell and cmd);
 * - otherwise → `'…'\''…'`.
 * A single-quoted piece never holds a backslash (fish reads `\'` and `\\` there): each run of
 * backslashes is its own double-quoted piece with every backslash doubled, `"\\"`.
 */
export function shellWord(value: string): string {
  if (value === '@self') {
    return '"@self"'
  }
  if (!value.includes('\\')) {
    return quotedPiece(value)
  }
  return value
    .split(/(\\+)/)
    .filter(Boolean)
    .map(piece =>
      piece.startsWith('\\') ? `"${piece.replaceAll('\\', '\\\\')}"` : quotedPiece(piece),
    )
    .join('')
}

/** One backslash-free piece of a word. */
function quotedPiece(value: string): string {
  if (BARE_WORD.test(value)) {
    return value
  }
  if (!value.includes("'")) {
    return `'${value}'`
  }
  if (!DOUBLE_QUOTE_SPECIAL.test(value)) {
    return `"${value}"`
  }
  return "'" + value.replaceAll("'", "'\\''") + "'"
}
