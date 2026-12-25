import type { AgentMainIpcPorts } from '../../application/ports/AgentMainIpcPorts'
import { getPublicTerminalSpawnCommand } from '../../../../platform/terminal/publicTerminalSpawnCommand'
import { getCommandExecutionEnvironment } from '../../../../platform/os/CommandEnvironmentService'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import { normalizePersistedAppState } from '../../../../platform/persistence/sqlite/normalize'
import { resolveAgentCliInvocation } from '../cli/AgentCliInvocation'
import { resolveAgentLaunchSpawn } from '../cli/AgentLaunchSpawnResolver'
import { listInstalledAgentProviders } from '../cli/AgentCliAvailability'
import { installAgentProvider } from '../cli/AgentProviderInstaller'
import { disposeAgentModelService, listAgentModels } from '../cli/AgentModelService'
import { disposeAgentExecutableResolver } from '../cli/AgentExecutableResolver'
import { listAgentSessions } from '../cli/AgentSessionCatalog'
import type { AgentSessionTitleCacheStore } from '../cli/AgentSessionTitleCacheStore'
import { locateAgentResumeSessionId } from '../cli/AgentSessionLocator'
import {
  readLastAssistantMessageFromOpenCodeSession,
  readLastAssistantMessageFromSessionFile,
} from '../watchers/SessionLastAssistantMessage'
import { resolveSessionFilePath } from '../watchers/SessionFileResolver'
import { ensureOpenCodeEmbeddedTuiConfigPath } from '../opencode/OpenCodeTuiConfig'
import {
  createAgentLaunchArtifactRoot,
  createBuiltinAgentProviderContributions,
} from '../providers/catalog/BuiltinAgentProviderCatalog'

export interface AgentMainIpcPortsOptions {
  getPersistenceStore: () => Promise<PersistenceStore>
  getAgentSessionTitleCacheStore?: () => Promise<AgentSessionTitleCacheStore>
  /** Electron's `userData` directory, read when the provider catalog is built. */
  getUserDataPath: () => string
  appVersion?: string | null
}

export function createAgentMainIpcPorts(options: AgentMainIpcPortsOptions): AgentMainIpcPorts {
  return {
    readPersistedSettings: async () => {
      const store = await options.getPersistenceStore()
      return normalizePersistedAppState(await store.readAppState())?.settings
    },
    createProviderContributions: () =>
      createBuiltinAgentProviderContributions({
        artifactRoot: createAgentLaunchArtifactRoot(options.getUserDataPath()),
        appVersion: options.appVersion ?? null,
        runtimeExecutable: process.execPath,
        runtimePlatform: process.platform,
      }),
    listInstalledProviders: async input => {
      // Asked by a person who may just have installed one, so what was found before does not count.
      disposeAgentExecutableResolver()
      return await listInstalledAgentProviders(input)
    },
    installProvider: async provider => await installAgentProvider(provider),
    listModels: async input => await listAgentModels(input),
    listSessions: async input => {
      // 标题缓存(L2)仅为加速;获取失败时降级为无持久缓存,绝不影响列表本身。
      const titleCache = await options.getAgentSessionTitleCacheStore?.().catch(() => undefined)
      return await listAgentSessions(input, { titleCache })
    },
    locateResumeSessionId: async input => await locateAgentResumeSessionId(input),
    resolveSessionFilePath: async input => await resolveSessionFilePath(input),
    readLastAssistantMessageFromOpenCodeSession: async (sessionId, cwd) =>
      await readLastAssistantMessageFromOpenCodeSession(sessionId, cwd),
    readLastAssistantMessageFromSessionFile: async (provider, filePath) =>
      await readLastAssistantMessageFromSessionFile(provider, filePath),
    ensureOpenCodeEmbeddedTuiConfigPath: async () => await ensureOpenCodeEmbeddedTuiConfigPath(),
    getCommandExecutionEnvironment: async overrides =>
      await getCommandExecutionEnvironment(overrides),
    resolveCliInvocation: async invocation => await resolveAgentCliInvocation(invocation),
    resolveLaunchSpawn: async request => await resolveAgentLaunchSpawn(request),
    getPublicSpawnCommand: spawn => getPublicTerminalSpawnCommand(spawn),
    dispose: () => {
      disposeAgentExecutableResolver()
      disposeAgentModelService()
    },
  }
}
