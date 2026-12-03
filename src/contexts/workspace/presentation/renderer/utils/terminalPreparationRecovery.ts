// A terminal (or agent) window whose preparation failed with `approved_path_required` (#427) acts
// through this port: the shell, which owns hydration and the app store, implements and registers
// it; windows and the places that approve a folder call it. The workspace layer may not import the
// shell, so the two meet here and nowhere else.
export interface TerminalPreparationRecoveryPort {
  /** Prepares the node again (the Retry action). */
  retryNode(nodeId: string): Promise<void>
  /** Approves the node's folder through the human-only path, then prepares the nodes waiting for it. */
  approveFolder(nodeId: string): Promise<void>
  /** A root became approved: every node waiting for approval is prepared again, once. */
  recoverAfterRootApproval(): Promise<void>
}

let port: TerminalPreparationRecoveryPort | null = null

export function registerTerminalPreparationRecoveryPort(
  next: TerminalPreparationRecoveryPort,
): () => void {
  port = next
  return () => {
    if (port === next) {
      port = null
    }
  }
}

export const terminalPreparationRecovery = {
  retry: async (nodeId: string): Promise<void> => {
    await port?.retryNode(nodeId)
  },
  approveFolder: async (nodeId: string): Promise<void> => {
    await port?.approveFolder(nodeId)
  },
  rootApproved: async (): Promise<void> => {
    await port?.recoverAfterRootApproval()
  },
}
