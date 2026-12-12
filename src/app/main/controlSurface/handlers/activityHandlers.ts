import { activityListOperation } from '../../../../shared/contracts/controlSurface/operations/domains/activity'
import type { ListActivityResult } from '../../../../shared/contracts/dto/grantActivity'
import type { ControlSurface } from '../controlSurface'
import type { GrantActivityLog } from '../http/grantActivityLog'
import { registerOperation } from '../registerOperation'

export function registerActivityHandlers(
  controlSurface: ControlSurface,
  log: Pick<GrantActivityLog, 'list'>,
): void {
  registerOperation(controlSurface, activityListOperation, {
    defaultErrorCode: 'common.unexpected',
    // A person sees every entry; an agent terminal only those made from its own project.
    handle: async (ctx, input): Promise<ListActivityResult> => ({
      entries: await log.list(
        ctx.requestAuth?.kind === 'session-grant'
          ? { ...input, projectId: ctx.requestAuth.grant.projectId }
          : input,
      ),
    }),
  })
}
