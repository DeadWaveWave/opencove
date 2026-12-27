import {
  resolveCanonicalNodeSize,
  resolveImageNodeSizeFromNaturalDimensions,
  type WorkspaceCanonicalSizeBucket,
} from '../workspaceNodeSizing'
import { resolvePresentedNodeKind } from '../workspaceNodePresentation'
import type { WorkspaceArrangeNode } from './workspaceArrange.shared'

export function normalizeWorkspaceNodesToCanonicalSizing<N extends WorkspaceArrangeNode>({
  nodes,
  enabled,
  nodeIdSet,
  bucket,
}: {
  nodes: N[]
  enabled: boolean
  nodeIdSet: Set<string>
  bucket: WorkspaceCanonicalSizeBucket
}): { nodes: N[]; didChange: boolean } {
  if (!enabled || nodeIdSet.size === 0) {
    return { nodes, didChange: false }
  }

  let didChange = false
  const nextNodes = nodes.map(node => {
    // A card block keeps its size: it is the cards it holds, laid out.
    if (!nodeIdSet.has(node.id) || node.data.presentation === 'card') {
      return node
    }

    const canonicalDesired = resolveCanonicalNodeSize({
      kind: resolvePresentedNodeKind(node.data),
      bucket,
    })
    const desired =
      node.data.kind === 'image'
        ? (() => {
            const image = node.data.image
            const naturalAspectRatio =
              image &&
              typeof image.naturalWidth === 'number' &&
              Number.isFinite(image.naturalWidth) &&
              image.naturalWidth > 0 &&
              typeof image.naturalHeight === 'number' &&
              Number.isFinite(image.naturalHeight) &&
              image.naturalHeight > 0
                ? image.naturalWidth / image.naturalHeight
                : null
            const fallbackAspectRatio =
              typeof node.data.width === 'number' &&
              Number.isFinite(node.data.width) &&
              node.data.width > 0 &&
              typeof node.data.height === 'number' &&
              Number.isFinite(node.data.height) &&
              node.data.height > 0
                ? node.data.width / node.data.height
                : null
            const aspectRatio = naturalAspectRatio ?? fallbackAspectRatio

            if (!aspectRatio || !Number.isFinite(aspectRatio) || aspectRatio <= 0) {
              return canonicalDesired
            }

            return resolveImageNodeSizeFromNaturalDimensions({
              naturalWidth: aspectRatio,
              naturalHeight: 1,
              preferred: canonicalDesired,
            })
          })()
        : canonicalDesired

    if (node.data.width === desired.width && node.data.height === desired.height) {
      return node
    }

    didChange = true
    return {
      ...node,
      data: {
        ...node.data,
        width: desired.width,
        height: desired.height,
      },
    }
  })

  return didChange ? { nodes: nextNodes, didChange } : { nodes, didChange: false }
}
