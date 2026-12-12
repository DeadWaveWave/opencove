import { namesList, thingName } from './dryRun'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Commands that already say what grew in a sentence of their own. */
const OWN_SENTENCE = new Set(['space update', 'canvas arrange'])

/**
 * A real write that moved things the caller did not name says so in one stderr line, from the
 * result's `pushed` and `ancestorsGrown`: `Notice: made room: moved "Docs" aside; Space "Review"
 * grew along.` It prints with -q and with --fields too: the fact stays true however it is shown.
 */
export function madeRoomNotice(path: readonly string[], value: unknown): string | undefined {
  if (!isRecord(value) || OWN_SENTENCE.has(path.join(' '))) {
    return undefined
  }
  const rows = (key: string) => (Array.isArray(value[key]) ? value[key].filter(isRecord) : [])
  const moved = rows('pushed')
    .map(item => thingName({ ...item, kind: item.kind === 'space' ? 'space' : undefined }))
    .filter((name): name is string => !!name)
  const grown = rows('ancestorsGrown')
    .map(item => thingName({ ...item, kind: 'space' }))
    .filter((name): name is string => !!name)
  const parts = [
    ...(moved.length ? [`moved ${namesList(moved)} aside`] : []),
    ...(grown.length ? [`${namesList(grown)} grew along`] : []),
  ]
  return parts.length ? `Notice: made room: ${parts.join('; ')}.` : undefined
}
