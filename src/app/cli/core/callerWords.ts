/**
 * The caller's argv as the words every `next` command starts from: the command as typed, minus
 * the credential. `--token <value>` and `--token=<value>` are dropped (the caller already has the
 * token in its environment or connection file; a `next` is printed, logged and pasted). Words
 * after `--` are free text and kept.
 */
export function callerWords(argv: readonly string[]): string[] {
  const words: string[] = []
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index]
    if (word === '--') {
      words.push(...argv.slice(index))
      break
    }
    if (word === '--token') {
      index += 1
      continue
    }
    if (word.startsWith('--token=')) {
      continue
    }
    words.push(word)
  }
  return words
}
