import type { ResidentContext } from '../../../../../shared/runtime/agentHook/residentContext'
import type { AgentLaunchArtifactRegistrar } from '../../../application/ports/AgentProviderContribution'
import {
  createAgentLaunchArtifactFile,
  type AgentLaunchArtifactRoot,
} from './AgentLaunchArtifactFile'

/** Resolves the primer for one launch from the executing Worker's setting; `null` skips it. */
export type ResidentPrimerSource = (
  residentContext: ResidentContext | undefined,
) => Promise<string | null>

/** Same budget as the SessionStart reply race of the Claude/Codex relay. */
const RESIDENT_PRIMER_RESOLVE_TIMEOUT_MS = 250

/** Fail-open: a slow, failing or absent settings read launches without the primer. */
export async function resolveResidentPrimerWithin(
  source: ResidentPrimerSource | undefined,
  residentContext: ResidentContext | undefined,
  timeoutMs = RESIDENT_PRIMER_RESOLVE_TIMEOUT_MS,
): Promise<string | null> {
  if (!source || !residentContext || residentContext === 'none') {
    return null
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      source(residentContext).catch(() => null),
      new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), timeoutMs)
        timer.unref?.()
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export interface ResidentPrimerDeliveryCommand {
  readonly artifactRoot: AgentLaunchArtifactRoot
  readonly artifacts: AgentLaunchArtifactRegistrar
  readonly environment: Readonly<NodeJS.ProcessEnv>
  readonly primer: string
  readonly platform: NodeJS.Platform
}

/** Extra environment for one launch; `{}` means the primer is not delivered. */
type ResidentPrimerEnvironment = Readonly<Record<string, string>>

const OPENCODE_INLINE_CONFIG = 'OPENCODE_CONFIG_CONTENT'
const GLOB_CHARACTERS = /[*?[\]{}]/

/**
 * OpenCode: the inline config layer (`OPENCODE_CONFIG_CONTENT`, https://opencode.ai/docs/config/)
 * adds one absolute `instructions` entry. Instruction entries from every config document are
 * combined, and an absolute path is used as written (https://opencode.ai/docs/rules/), so the
 * user's own instructions and AGENTS.md files keep loading. A caller-provided inline config is
 * never replaced: the primer is skipped instead.
 */
export async function prepareOpenCodeResidentPrimer(
  command: ResidentPrimerDeliveryCommand,
): Promise<ResidentPrimerEnvironment> {
  if (command.environment[OPENCODE_INLINE_CONFIG] !== undefined) {
    return {}
  }
  const file = command.artifacts.track(
    'opencode-resident-primer',
    await createAgentLaunchArtifactFile(
      command.artifactRoot,
      'opencove-opencode-primer-',
      'opencove.md',
      `${command.primer}\n`,
    ),
  )
  if (GLOB_CHARACTERS.test(file.path)) {
    return {}
  }
  return { [OPENCODE_INLINE_CONFIG]: JSON.stringify({ instructions: [file.path] }) }
}
