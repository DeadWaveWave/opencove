import { createAppError } from '../../../../shared/errors/appError'
import {
  grantTargetRefusal,
  otherProjectRefusalKind,
} from '../../../../shared/errors/grantTargetRefusal'
import {
  isNodeControlRevisionConflict,
  requireNodeControlState,
  type NodeControlAppState,
  type NodeControlAppStateStore,
} from './nodeControlState'

/** `unchanged: true` means the plan found nothing to do: the commit writes nothing. */
export type NodeMutationPlan<T> = { state: NodeControlAppState; value: T; unchanged?: boolean }

/** A session grant's identity; `anyProject` at the Operator level, which writes in any project. */
export type NodeMutationAuthority = {
  projectId: string
  nodeId: string | null
  anyProject?: boolean
  /** Whether the grant's session hosts an agent; words a project refusal (only true offers Operator). */
  hostsAgent?: boolean
  /** The person's own shell on the canvas (`GrantControl.personShell`); absent means it is not. */
  personShell?: boolean
}

/** Only a definite CAS conflict permits replay of the read-only plan, never an unknown outcome. */
export async function commitNodeMutation<T>(options: {
  store: NodeControlAppStateStore
  assertActive?: () => void
  /** Only for a plan that deliberately removes the last project, as the GUI's remove does. */
  allowEmptyWorkspaceOverwrite?: boolean
  plan: (state: NodeControlAppState) => NodeMutationPlan<T> | Promise<NodeMutationPlan<T>>
}): Promise<T & { revision: number }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    options.assertActive?.()
    // eslint-disable-next-line no-await-in-loop
    const expectedRevision = await options.store.readAppStateRevision()
    // eslint-disable-next-line no-await-in-loop
    const state = requireNodeControlState(await options.store.readAppState())
    // eslint-disable-next-line no-await-in-loop -- Authorization may read immutable lineage before committing this snapshot.
    const plan = await options.plan(state)
    if (plan.unchanged === true) {
      // A write that changes nothing writes nothing (e.g. a replay after another writer already
      // made the same change): report the revision this plan was made against.
      return { ...plan.value, revision: expectedRevision }
    }
    options.assertActive?.()
    // eslint-disable-next-line no-await-in-loop
    const result = await options.store.writeAppState(plan.state, {
      expectedRevision,
      ...(options.allowEmptyWorkspaceOverwrite ? { allowEmptyWorkspaceOverwrite: true } : {}),
    })
    if (result.ok) {
      // eslint-disable-next-line no-await-in-loop -- Preserve the existing store revision fallback.
      const revision = result.revision ?? (await options.store.readAppStateRevision())
      return {
        ...plan.value,
        revision,
      }
    }
    if (!isNodeControlRevisionConflict(result.error) || attempt === 2) {
      throw createAppError(result.error)
    }
  }
  throw new Error('Node mutation persistence attempts exhausted.')
}

export function nodePayload(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function assertMutationProject(
  projectId: string,
  authority: NodeMutationAuthority | undefined,
  operationId: string,
): void {
  if (authority && !authority.anyProject && authority.projectId !== projectId) {
    throw grantTargetRefusal(otherProjectRefusalKind(authority.hostsAgent), operationId)
  }
}
