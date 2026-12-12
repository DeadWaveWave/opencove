/** Characters a word may carry unquoted: the same in every shell `next` is pasted into. */
export const BARE_WORD = /^[a-zA-Z0-9_.,:/=-]+$/

/**
 * Characters that are special inside double quotes in some shell (sh/bash/zsh/fish: `"` `$` `` ` ``
 * `\`; cmd: `%` `!`; PowerShell also takes U+201C-U+201E as double quotes), plus CR and LF.
 */
export const DOUBLE_QUOTE_SPECIAL = /["$`\\%!\r\n“”„]/

/**
 * The canonical quoting of one command word, for every `next` (CLI and Worker). It is POSIX shell
 * syntax, and the CLI renders it for the caller's shell (`shellCommand.ts`):
 * - `@self` → `"@self"` (PowerShell would read a bare `@self` as splatting);
 * - safe characters only → bare;
 * - no apostrophe → `'value'`;
 * - an apostrophe and nothing special in double quotes → `"value"` (the same in sh, bash, zsh,
 *   fish, PowerShell and cmd);
 * - otherwise → `'…'\''…'`.
 */
export function shellWord(value: string): string {
  if (value === '@self') {
    return '"@self"'
  }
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
