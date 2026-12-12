import type { CommandArgs, CommandContext, OptionSpec, RenderSpec } from '../core/command'
import { usage } from '../core/errors'
import { requireWorkerOperation } from '../core/operationDiscovery'

/** `space list --archived`: the records `space archive` saved, as the app's archive window lists. */
export const archivedOption: OptionSpec = {
  type: 'boolean',
  description: 'List archive records instead, newest first',
}

export const archivedRender: RenderSpec = {
  listKey: 'records',
  fields: ['id', 'spaceId', 'name', 'archivedAt', 'nodes', 'branch', 'pullRequest'],
  columns: ['id', 'name', 'archivedAt', 'nodes', 'branch'],
  examples: [
    'opencove space list --archived --fields name,archivedAt',
    '{"projectId":"p","records":[{"id":"r","name":"Review","archivedAt":"2026-01-01T10:00:00.000Z","nodes":3}]}',
  ],
}

export function archivedInput(o: CommandArgs['options']) {
  if (o.project === undefined) {
    usage('space list --archived needs a project: add --project <selector>.', undefined, [
      'opencove project list',
    ])
  }
  return { projectId: o.project }
}

export async function listArchived(ctx: CommandContext) {
  // An older Worker has no archive read: exit 5 before asking it.
  await requireWorkerOperation(ctx.invoke, 'space.listArchived')
  return ctx.invoke('space.listArchived', archivedInput(ctx.options))
}
