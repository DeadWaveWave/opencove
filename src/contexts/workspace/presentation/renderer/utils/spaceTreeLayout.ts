// Space tree helpers live in the domain so the canvas and the Worker share one implementation.
export {
  buildOwningSpaceIdByNodeId,
  buildSpaceById,
  buildSpaceTreeGroupIdResolver,
  resolveAncestorSpaceIds,
} from '@contexts/workspace/domain/spaceTreeLayout'
