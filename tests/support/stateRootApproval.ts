import type { ApproveStateRoots } from '../../src/platform/persistence/sqlite/stateRootApproval'

// For specs about persistence itself: the state-write boundary needs the approve-roots port to be
// built (#427), and these specs do not look at approval.
export const approveNoRoots: { approveStateRoots: ApproveStateRoots } = {
  approveStateRoots: async () => undefined,
}
