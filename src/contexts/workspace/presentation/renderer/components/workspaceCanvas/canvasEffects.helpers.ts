/**
 * Whether the document has what a focus request needs to be served: the window it names, or the
 * Space it names with a rect or with one of its windows (the rect is computed from them). The
 * navigation retries a request that is not served when this turns true.
 */
export function isFocusTargetShown(
  nodes: readonly { id: string }[],
  spaces: readonly { id: string; rect?: unknown; nodeIds: readonly string[] }[],
  focusNodeId: string | null | undefined,
  focusSpaceId: string | null | undefined,
): boolean {
  if (focusNodeId) {
    return nodes.some(node => node.id === focusNodeId)
  }

  const space = focusSpaceId ? spaces.find(candidate => candidate.id === focusSpaceId) : undefined
  if (!space) {
    return false
  }

  return Boolean(space.rect) || space.nodeIds.some(id => nodes.some(node => node.id === id))
}
