import type { CommandContext, OptionSpec, RenderSpec } from '../core/command'
import { requireWorkerOperation } from '../core/operationDiscovery'
import { projectForRead } from './tree'

/** `space list --archived`: the records `space archive` saved, as the app's archive window lists. */
export const archivedOption: OptionSpec = {
  type: 'boolean',
  description: 'List archive records instead, newest first',
}

export const archivedRender: RenderSpec = {
  listKey: 'records',
  fields: ['id', 'spaceId', 'name', 'archivedAt', 'nodes', 'closed', 'branch', 'pullRequest'],
  columns: ['id', 'name', 'archivedAt', 'nodes', 'closed', 'branch'],
  examples: [
    'opencove space list --archived --fields name,archivedAt',
    '{"projectId":"p","records":[{"id":"r","name":"Review","archivedAt":"2026-01-01T10:00:00.000Z","nodes":3,"closed":1}]}',
  ],
}

export async function listArchived(ctx: CommandContext) {
  // An older Worker has no archive read: exit 5 before asking it.
  await requireWorkerOperation(ctx.invoke, 'space.listArchived')
  // The project as `space list` reads it: --project, the caller's, or the only one.
  return ctx.invoke('space.listArchived', {
    projectId: await projectForRead(ctx, 'space list --archived'),
  })
}
