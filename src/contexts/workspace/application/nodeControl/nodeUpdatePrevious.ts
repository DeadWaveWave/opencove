import type { CanvasNodeDetailDto, UpdateNodePreviousDto } from '../../../../shared/contracts/dto'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * What an update replaced: each field that differs between the node as node get showed it before
 * the write and after it, with its value before. Both details come from the one state the update
 * planned on, so a dry run and the real run report the same fields. `titlePinned` says whether
 * the old title was the user's (pinned) before and after the write: a replaced automatic title is
 * marked, because writing it back pins it and automatic titles stop.
 */
export function previousNodeFields(
  before: CanvasNodeDetailDto,
  after: CanvasNodeDetailDto,
  titlePinned: { before: boolean; after: boolean } = { before: false, after: false },
): UpdateNodePreviousDto {
  const beforeData = before.data as Record<string, unknown>
  const afterData = after.data as Record<string, unknown>
  const data = Object.fromEntries(
    Object.keys({ ...beforeData, ...afterData })
      .filter(key => key !== 'kind' && !same(beforeData[key], afterData[key]))
      .map(key => [key, beforeData[key]]),
  )
  return {
    ...(before.title !== after.title
      ? {
          title: before.title,
          ...(!titlePinned.before && titlePinned.after ? { titleWasAutomatic: true as const } : {}),
        }
      : {}),
    ...(!same(before.frame, after.frame) ? { frame: before.frame } : {}),
    ...(before.labelColor !== after.labelColor ? { labelColor: before.labelColor ?? null } : {}),
    ...(Object.keys(data).length ? { data } : {}),
  }
}
