export interface DocumentNavigationLocation {
  line?: number
  column?: number
  lineEnd?: number
  columnEnd?: number
}

export interface DocumentNavigationIntent extends DocumentNavigationLocation {
  requestId: number
  uri: string
  mountId: string | null
}

interface DocumentNavigationSpace {
  id: string
  targetMountId?: string | null
  nodeIds: string[]
}

/** Visual containment cannot change the filesystem that produced a terminal link. */
export function resolveDocumentNavigationDestination(
  spaces: readonly DocumentNavigationSpace[],
  sourceNodeId: string,
  mountId: string | null,
): { spaceId: string | null } | null {
  const containingSpace = spaces.find(space => space.nodeIds.includes(sourceNodeId))
  if (
    containingSpace &&
    (mountId === null || (containingSpace.targetMountId ?? null) === mountId)
  ) {
    return { spaceId: containingSpace.id }
  }
  if (mountId === null) {
    return { spaceId: null }
  }
  const matching = spaces.filter(space => space.targetMountId === mountId)
  if (matching.length === 1) {
    return { spaceId: matching[0].id }
  }
  // A mounted source outside every Space opens at workspace root; the document carries the
  // source mount in its own binding, so no Space has to supply it.
  return containingSpace ? null : { spaceId: null }
}

/**
 * The file a link names in the Space that holds its source. An agent keeps its mount when its Space
 * moves to a local worktree outside the mount root as written, which has no mount (#995): there a
 * printed real path is the file's own URI, without the mount, as that Space's Explorer names it.
 */
export function resolveDocumentNavigationRequest<
  Request extends { uri: string; mountId: string | null; unmountedUri?: string },
>(spaces: readonly DocumentNavigationSpace[], sourceNodeId: string, request: Request): Request {
  const containingSpace = spaces.find(space => space.nodeIds.includes(sourceNodeId))
  return request.unmountedUri !== undefined &&
    containingSpace &&
    (containingSpace.targetMountId ?? null) !== request.mountId
    ? { ...request, uri: request.unmountedUri, mountId: null }
    : request
}

interface DocumentNavigationTextModel {
  getLineCount: () => number
  getLineMaxColumn: (lineNumber: number) => number
}

function positiveInteger(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : null
}

export function resolveDocumentNavigationRange(
  location: DocumentNavigationLocation,
  model: DocumentNavigationTextModel,
): {
  startLineNumber: number
  startColumn: number
  endLineNumber: number
  endColumn: number
} | null {
  const line = positiveInteger(location.line)
  if (line === null) {
    return null
  }
  const startLineNumber = Math.min(line, model.getLineCount())
  const startColumn = Math.min(
    positiveInteger(location.column) ?? 1,
    model.getLineMaxColumn(startLineNumber),
  )
  const endLineNumber = Math.max(
    startLineNumber,
    Math.min(positiveInteger(location.lineEnd) ?? startLineNumber, model.getLineCount()),
  )
  const endColumn = Math.min(
    positiveInteger(location.columnEnd) ??
      (endLineNumber === startLineNumber ? startColumn : model.getLineMaxColumn(endLineNumber)),
    model.getLineMaxColumn(endLineNumber),
  )
  return {
    startLineNumber,
    startColumn,
    endLineNumber,
    endColumn: endLineNumber === startLineNumber ? Math.max(startColumn, endColumn) : endColumn,
  }
}
