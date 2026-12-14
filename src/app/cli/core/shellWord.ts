import { shellWord } from '../../../shared/utils/shellWord'

export { shellWord }

/**
 * One runnable command line from unquoted words, each quoted exactly once. Build every `next`
 * from words through this, never by interpolating caller or canvas text into a template.
 */
export function commandLine(...words: string[]): string {
  return words.map(shellWord).join(' ')
}
