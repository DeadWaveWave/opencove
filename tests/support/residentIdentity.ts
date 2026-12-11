import {
  buildResidentPrimer,
  type ResidentCanvasIdentity,
} from '../../src/shared/runtime/agentHook/residentContext'

/** Neutral canvas identity for resident-guidance tests. */
export const TEST_RESIDENT_IDENTITY: ResidentCanvasIdentity = {
  nodeId: 'node-123',
  spaceId: 'space-123',
  projectId: 'project-123',
}

export const TEST_RESIDENT_SETTINGS = { controlLevel: 'collaborator' } as const

/** The primer a collaborator-level test identity receives. */
export const TEST_RESIDENT_PRIMER = buildResidentPrimer(
  TEST_RESIDENT_IDENTITY,
  TEST_RESIDENT_SETTINGS,
)

/** Adapts an on/off setting read to the channel's settings resolver (`null` is Off). */
export function fromEnabled(
  resolve: () => Promise<boolean>,
): () => Promise<typeof TEST_RESIDENT_SETTINGS | null> {
  return async () => ((await resolve()) ? TEST_RESIDENT_SETTINGS : null)
}
