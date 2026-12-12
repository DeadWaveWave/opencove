// @vitest-environment node
import { expect, it } from 'vitest'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { sessionGrantAccess } from '../../../src/app/main/controlSurface/http/sessionGrantAuthorization'
import { grantWriteTargets } from '../../../src/app/main/controlSurface/http/sessionGrantTargets'

// The collaborator level is exactly the policy before control levels existed. The fixture was
// generated from the hand-written table before it was replaced by class-derived rules; it pins
// every decision (local, delegated and read-tier callers) and every constrained check's reason
// and rejected fields, and the project-target fields of every canvas/runtime/coordinate write.
// Regenerate only for a deliberate collaborator change (vitest -u).
/** One line per operation (a string keeps the fixture in the shape Prettier leaves alone). */
function describeTargets(id: string): string {
  const targets = grantWriteTargets(id)!
  return 'none' in targets
    ? `none: ${targets.none}`
    : Object.entries(targets)
        .map(([kind, paths]) => `${kind}: ${(paths as readonly string[]).join(', ')}`)
        .join('; ')
}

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
      // Canvas, runtime and coordinate writes: the payload fields whose project must be the
      // grant's own at this level (or why the operation has no project target).
      ...(grantWriteTargets(id) ? { projectTargets: describeTargets(id) } : {}),
    }
  }
  return decisions
}

it('keeps every collaborator decision identical to the pre-level policy', async () => {
  await expect(`${JSON.stringify(collaboratorDecisions(), null, 2)}\n`).toMatchFileSnapshot(
    './__snapshots__/sessionGrantDecisions.collaborator.json',
  )
})
