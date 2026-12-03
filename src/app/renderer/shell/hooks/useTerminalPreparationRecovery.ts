import { useEffect } from 'react'
import { registerTerminalPreparationRecoveryPort } from '@contexts/workspace/presentation/renderer'
import {
  approveTerminalFolder,
  recoverNodesAwaitingApproval,
  retryTerminalPreparation,
} from './terminalPreparationRecovery'

export function useTerminalPreparationRecovery(): void {
  useEffect(
    () =>
      registerTerminalPreparationRecoveryPort({
        retryNode: retryTerminalPreparation,
        approveFolder: approveTerminalFolder,
        recoverAfterRootApproval: recoverNodesAwaitingApproval,
      }),
    [],
  )
}
