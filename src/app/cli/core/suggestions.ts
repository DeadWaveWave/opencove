/** Suggestions are diagnostics only; never use them to resolve a target. */
export function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const old = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + Number(a[i - 1] !== b[j - 1]))
      prev = old
    }
  }
  return row[b.length]
}

/**
 * The names a mistyped word plausibly meant, best first: a name the word starts (prefix), then
 * within one edit for a word of four characters or fewer, two for a longer one. A rare name
 * (such as an Advanced command) is offered only within one edit.
 */
export function plausibleNames(
  typed: string,
  names: readonly string[],
  rare: (name: string) => boolean = () => false,
): string[] {
  const limit = typed.length <= 4 ? 1 : 2
  return names
    .map(name => ({
      name,
      distance: editDistance(typed, name),
      prefix: typed.length >= 2 && name.startsWith(typed),
    }))
    .filter(({ name, distance, prefix }) =>
      rare(name) ? distance <= 1 : distance <= limit || prefix,
    )
    .sort(
      (a, b) =>
        Number(b.prefix) - Number(a.prefix) ||
        a.distance - b.distance ||
        a.name.localeCompare(b.name),
    )
    .map(({ name }) => name)
}
