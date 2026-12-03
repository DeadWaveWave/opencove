import type { AgentSettings } from '@contexts/settings/domain/agentSettings'
import type { TerminalClientDisplayCalibration } from '@contexts/settings/domain/terminalDisplayCalibration'
import { useAppQuitPersistenceFlush } from './useAppQuitPersistenceFlush'
import { usePtyWorkspaceRuntimeSync } from './usePtyWorkspaceRuntimeSync'
import { useTerminalPreparationRecovery } from './useTerminalPreparationRecovery'
import { useTerminalDisplayAlignmentLifecycle } from './useTerminalDisplayAlignmentLifecycle'
import { useWorkerSyncStateUpdates } from './useWorkerSyncStateUpdates'
import { useWorkspaceMountRepair } from './useWorkspaceMountRepair'
import { useWebsiteWindowEvents } from './useWebsiteWindowEvents'
import { useWebsiteWindowPolicySync } from './useWebsiteWindowPolicySync'

export function useAppShellRuntimeLifecycles(options: {
  isPersistReady: boolean
  requestPersistFlush: () => void
  agentSettings: AgentSettings
  setAgentSettings: (action: AgentSettings | ((previous: AgentSettings) => AgentSettings)) => void
}): TerminalClientDisplayCalibration | null {
  usePtyWorkspaceRuntimeSync()
  useTerminalPreparationRecovery()
  useAppQuitPersistenceFlush({ enabled: options.isPersistReady })
  useWorkerSyncStateUpdates({ enabled: options.isPersistReady })
  useWorkspaceMountRepair({
    enabled: options.isPersistReady,
    requestPersistFlush: options.requestPersistFlush,
  })
  useWebsiteWindowEvents()
  useWebsiteWindowPolicySync(options.agentSettings.websiteWindowPolicy)
  return useTerminalDisplayAlignmentLifecycle({
    isPersistReady: options.isPersistReady,
    agentSettings: options.agentSettings,
    setAgentSettings: options.setAgentSettings,
  })
}
