// @vitest-environment node
import { expect, it } from 'vitest'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { sessionGrantAccess } from '../../../src/app/main/controlSurface/http/sessionGrantAuthorization'

// The collaborator level is exactly the policy before control levels existed. The fixture was
// generated from the hand-written table before it was replaced by class-derived rules; it pins
// every decision (local, delegated and read-tier callers) and every constrained check's reason
// and rejected fields. Regenerate only for a deliberate collaborator change (vitest -u).
function collaboratorDecisions() {
  const decisions: Record<string, unknown> = {}
  for (const { id } of [...CONTROL_SURFACE_OPERATIONS].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const local = sessionGrantAccess(id, { tier: 'interact' })
    decisions[id] = {
      local: local.access,
      delegated: sessionGrantAccess(id, { tier: 'interact', delegated: true }).access,
      read: sessionGrantAccess(id, { tier: 'read' }).access,
      ...(local.access === 'constrained'
        ? { reason: local.reason, rejectedFields: local.rejectedFields }
        : {}),
    }
  }
  return decisions
}

it('keeps every collaborator decision identical to the pre-level policy', async () => {
  await expect(`${JSON.stringify(collaboratorDecisions(), null, 2)}\n`).toMatchFileSnapshot(
    './__snapshots__/sessionGrantDecisions.collaborator.json',
  )
})
