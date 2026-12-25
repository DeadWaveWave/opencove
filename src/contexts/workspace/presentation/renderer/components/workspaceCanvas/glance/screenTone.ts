/** What a line of output reports; most lines report nothing. */
export type ScreenTone = 'text' | 'pass' | 'fail'

const word = (words: string): RegExp =>
  // Not a part of a name or a path: `error.ts` reports nothing.
  new RegExp(`(?<![\\w./\\\\-])(?:${words})(?![\\w/\\\\-]|\\.\\w)`, 'iu')
/** "0 failed" and "no errors" are good news, "0 failed" also behind the mark of a failure. */
const NO_FAILURE =
  /(?:(?<!\S)[✗✘✖×❌]\s+(?=0 ))?(?<![\w.])(?:0|no) (?:errors?|fail(?:ed|ures?|ing)?|problems?|vulnerabilities)\b/giu
const FAIL_MARK = /(?:^|\s)[✗✘✖×❌](?=\s|$)|ELIFECYCLE|\bERR!/u
const FAIL = word('errors?|fail(?:ed|ure|ures|ing)?|fatal|panic|exception|not ok')
const PASS_MARK = /(?:^|\s)[✓✔√✅](?=\s|$)/u
const PASS = word('pass(?:ed|ing)?|ok|success(?:ful|fully)?')

export function readScreenTone(line: string): ScreenTone {
  const rest = line.replace(NO_FAILURE, '')
  if (FAIL_MARK.test(rest) || FAIL.test(rest)) {
    return 'fail'
  }
  return rest !== line || PASS_MARK.test(rest) || PASS.test(rest) ? 'pass' : 'text'
}

/** Up to the newest line that says something: a rule or a progress bar under it does not. */
export function dropSilentEnd(lines: readonly string[]): readonly string[] {
  const last = lines.findLastIndex(line => /[\p{L}\p{N}]{2}/u.test(line))
  return last === lines.length - 1 ? lines : lines.slice(0, last + 1)
}
