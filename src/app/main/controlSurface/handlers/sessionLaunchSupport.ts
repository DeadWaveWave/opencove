import { createServer } from 'node:net'
import { AGENT_PROVIDER_DESCRIPTORS } from '../../../../shared/contracts/agentProviderDescriptors'
import type { CommandFileArgument } from '../../../../shared/types/commandFileArgument'
import { resolveAgentLaunchSpawn } from '../../../../contexts/agent/infrastructure/cli/AgentLaunchSpawnResolver'
export { getPublicTerminalSpawnCommand } from '../../../../platform/terminal/publicTerminalSpawnCommand'
import { resolveLocalWorkerEndpointRef } from '../../../../contexts/project/application/resolveLocalWorkerEndpointRef'
import { toFileUri } from '../../../../contexts/filesystem/domain'
import {
  isSelectableAgentProvider,
  isValidProvider,
  normalizeAgentSettings,
  resolveSelectableAgentProvider,
  type AgentProvider,
} from '../../../../contexts/settings/domain/agentSettings'
import type {
  AgentLaunchMode,
  ExecutionContextDto,
  WorkerEndpointKindDto,
} from '../../../../shared/contracts/dto'

export const LOCAL_AGENT_SERVER_HOSTNAME = '127.0.0.1'

export function resolveAgentPtySpawnState(
  provider: AgentProvider,
  prompt: string,
  mode: AgentLaunchMode,
) {
  const hasObservablePromptStart =
    AGENT_PROVIDER_DESCRIPTORS[provider].capabilities.promptLaunchAssumesWorking
  return {
    agentProvider: provider,
    initialAgentState:
      hasObservablePromptStart && mode === 'new' && prompt.trim().length > 0
        ? ('working' as const)
        : ('standby' as const),
  }
}

function normalizeOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null
  }

  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export async function reserveLoopbackPort(hostname: string): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer()
    server.unref()

    server.once('error', reject)
    server.listen(0, hostname, () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to reserve local loopback port')))
        return
      }

      server.close(error => {
        if (error) {
          reject(error)
          return
        }

        resolve(address.port)
      })
    })
  })
}

export function resolveExecutionContextDto(
  workingDirectory: string,
  options: {
    projectId?: string | null
    spaceId?: string | null
    mountId?: string | null
    targetId?: string | null
    endpointId?: string | null
    endpointKind?: WorkerEndpointKindDto | null
    targetRootPath?: string | null
    targetRootUri?: string | null
    scopeRootPath?: string | null
    scopeRootUri?: string | null
  } = {},
): ExecutionContextDto {
  const endpoint = resolveLocalWorkerEndpointRef()
  const endpointId = normalizeOptionalString(options.endpointId) ?? endpoint.endpointId
  const endpointKind = options.endpointKind ?? endpoint.kind
  const targetRootPath = normalizeOptionalString(options.targetRootPath) ?? workingDirectory
  const targetRootUri = normalizeOptionalString(options.targetRootUri) ?? toFileUri(targetRootPath)
  const scopeRootPath = normalizeOptionalString(options.scopeRootPath) ?? workingDirectory
  const scopeRootUri = normalizeOptionalString(options.scopeRootUri) ?? toFileUri(scopeRootPath)

  return {
    projectId: normalizeOptionalString(options.projectId) ?? null,
    spaceId: normalizeOptionalString(options.spaceId) ?? null,
    mountId: normalizeOptionalString(options.mountId) ?? null,
    targetId: normalizeOptionalString(options.targetId) ?? null,
    endpoint: {
      endpointId,
      kind: endpointKind satisfies WorkerEndpointKindDto,
    },
    target: {
      scheme: 'file',
      rootPath: targetRootPath,
      rootUri: targetRootUri,
    },
    scope: {
      rootPath: scopeRootPath,
      rootUri: scopeRootUri,
    },
    workingDirectory,
  }
}

export function resolveProviderFromSettings(
  requestedProvider: string | null,
  settings: ReturnType<typeof normalizeAgentSettings>,
  mode: AgentLaunchMode,
): AgentProvider {
  if (mode === 'resume' && isValidProvider(requestedProvider)) {
    return requestedProvider
  }

  return isSelectableAgentProvider(requestedProvider)
    ? requestedProvider
    : resolveSelectableAgentProvider(settings.defaultProvider)
}

interface ResolveSessionLaunchSpawnInput {
  workingDirectory: string
  defaultTerminalProfileId?: string | null
  command: string
  args: string[]
  fileArguments?: readonly CommandFileArgument[]
  provider?: AgentProvider | null
  executablePathOverride?: string | null
  env?: NodeJS.ProcessEnv
}

type ResolvedSessionLaunchSpawn = Awaited<ReturnType<typeof resolveAgentLaunchSpawn>>

export async function resolveSessionLaunchSpawn(
  input: ResolveSessionLaunchSpawnInput,
): Promise<ResolvedSessionLaunchSpawn> {
  const resolved = await resolveAgentLaunchSpawn({
    cwd: input.workingDirectory,
    profileId: input.defaultTerminalProfileId,
    command: input.command,
    args: input.args,
    executablePathOverride: input.executablePathOverride,
    env: input.env,
    ...(input.fileArguments ? { fileArguments: input.fileArguments } : {}),
  })

  return resolved
}
