import type { ErrorTarget } from '../core/command'
import { PROJECT_OF_MOUNTS_HINT } from '../core/uriInputs'
// Request paths and recovery commands are CLI metadata, not inferred from response data.
export const errorTargets: ErrorTarget[] = [
  {
    codes: ['worker.unavailable'],
    entity: 'Worker for space',
    fields: { spaceId: 'spaceId' },
    next: ['opencove endpoint list'],
  },
  {
    codes: ['worker.unavailable'],
    entity: 'Worker for mount',
    fields: { mountId: 'mountId' },
    next: ['opencove endpoint list'],
  },
  {
    codes: ['worker.unavailable'],
    entity: 'Worker for space',
    fields: { space: 'target.locator' },
    next: ['opencove endpoint list'],
  },
  {
    codes: ['session.not_found'],
    entity: 'Session',
    fields: { sessionId: 'sessionId' },
    next: ['opencove node list'],
  },
  {
    codes: ['worker.unavailable'],
    entity: 'Worker for space',
    fields: { space: 'space' },
    next: ['opencove endpoint list'],
  },
  {
    codes: ['worker.unavailable'],
    entity: 'Worker for session',
    fields: { sessionId: 'sessionId' },
    next: ['opencove node list'],
  },
  {
    codes: ['node.not_found', 'node.unsupported_operation'],
    entity: 'Node',
    fields: { nodeId: 'nodeId' },
    next: ['opencove node list'],
  },
  {
    codes: ['node.not_found'],
    entity: 'Node',
    fields: { nodeId: 'target.nodeId' },
    next: ['opencove node list'],
  },
  {
    codes: ['space.not_found', 'space.ambiguous'],
    entity: 'Space',
    fields: { spaceId: 'spaceId' },
    next: ['opencove space list'],
  },
  {
    codes: ['space.not_found', 'space.ambiguous'],
    entity: 'Space',
    fields: { space: 'space' },
    next: ['opencove space list'],
  },
  {
    codes: ['space.not_found', 'space.ambiguous'],
    entity: 'Space',
    fields: { space: 'target.locator' },
    next: ['opencove space list'],
  },
  {
    codes: ['project.not_found'],
    entity: 'Project',
    fields: { projectId: 'projectId' },
    next: ['opencove project list'],
  },
  {
    codes: ['mount.not_found', 'mount.unavailable'],
    entity: 'Mount',
    fields: { mountId: 'mountId' },
    hint: PROJECT_OF_MOUNTS_HINT,
    next: ['opencove mount list', 'opencove project list'],
  },
  {
    codes: ['worker.unavailable', 'endpoint.not_found', 'endpoint.unavailable'],
    entity: 'Endpoint',
    fields: { endpointId: 'endpointId' },
    next: ['opencove endpoint list'],
  },
  {
    codes: ['plugin.not_found'],
    entity: 'Plugin',
    fields: { pluginId: 'pluginId' },
    next: ['opencove plugin list'],
  },
]
