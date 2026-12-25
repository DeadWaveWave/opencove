import { IPC_CHANNELS } from '../../../../shared/contracts/ipc'
import type {
  InstallAgentProviderInput,
  InstallAgentProviderResult,
  ListInstalledAgentProvidersInput,
  ListInstalledAgentProvidersResult,
} from '../../../../shared/contracts/dto'
import { registerHandledIpc } from '../../../../platform/ipc/registerHandledIpc'
import type { AgentMainIpcPorts } from '../../application/ports/AgentMainIpcPorts'
import { normalizeInstallProviderPayload } from './validate'

/** Finds and installs agents on this computer. */
export function registerInstalledAgentIpcHandlers(
  ports: Pick<AgentMainIpcPorts, 'listInstalledProviders' | 'installProvider'>,
  readSavedOverrides?: () => Promise<
    ListInstalledAgentProvidersInput['executablePathOverrideByProvider']
  >,
): void {
  registerHandledIpc(
    IPC_CHANNELS.agentListInstalledProviders,
    async (
      _event,
      payload?: ListInstalledAgentProvidersInput,
    ): Promise<ListInstalledAgentProvidersResult> =>
      await ports.listInstalledProviders({
        executablePathOverrideByProvider:
          payload?.executablePathOverrideByProvider ?? (await readSavedOverrides?.()),
      }),
    { defaultErrorCode: 'common.unexpected' },
  )

  registerHandledIpc(
    IPC_CHANNELS.agentInstallProvider,
    async (_event, payload: InstallAgentProviderInput): Promise<InstallAgentProviderResult> =>
      await ports.installProvider(normalizeInstallProviderPayload(payload).provider),
    { defaultErrorCode: 'agent.install_failed' },
  )
}
