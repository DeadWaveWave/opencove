import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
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

const GEMINI_SYSTEM_DEFAULTS = 'GEMINI_CLI_SYSTEM_DEFAULTS_PATH'
const GEMINI_SYSTEM_SETTINGS = 'GEMINI_CLI_SYSTEM_SETTINGS_PATH'

/** Gemini CLI `getSystemDefaultsPath()` (packages/cli/src/config/settings.ts). */
function geminiSystemDefaultsPath(
  environment: Readonly<NodeJS.ProcessEnv>,
  platform: NodeJS.Platform,
): string {
  const settings =
    environment[GEMINI_SYSTEM_SETTINGS] ||
    (platform === 'darwin'
      ? '/Library/Application Support/GeminiCli/settings.json'
      : '/etc/gemini-cli/settings.json')
  return join(dirname(settings), 'system-defaults.json')
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

function quotePosixShell(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

/**
 * Gemini CLI: a private system-defaults layer (`GEMINI_CLI_SYSTEM_DEFAULTS_PATH`, the lowest
 * settings precedence, https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/configuration.md)
 * holds one SessionStart command hook whose JSON `hookSpecificOutput.additionalContext` Gemini
 * injects as session context (docs/hooks/reference.md). Hook arrays concatenate across settings
 * layers (`MergeStrategy.CONCAT` in packages/cli/src/config/settingsSchema.ts), so user and project
 * hooks are kept. POSIX only (hooks run through `bash -c`); skipped when the caller already chose a
 * system-defaults path or a real system-defaults file exists, because this layer would shadow it.
 */
export async function prepareGeminiResidentPrimer(
  command: ResidentPrimerDeliveryCommand,
): Promise<ResidentPrimerEnvironment> {
  if (
    command.platform === 'win32' ||
    command.environment[GEMINI_SYSTEM_DEFAULTS] !== undefined ||
    (await exists(geminiSystemDefaultsPath(command.environment, command.platform)))
  ) {
    return {}
  }
  const output = command.artifacts.track(
    'gemini-resident-primer-output',
    await createAgentLaunchArtifactFile(
      command.artifactRoot,
      'opencove-gemini-primer-',
      'session-start.json',
      JSON.stringify({
        hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: command.primer },
      }),
    ),
  )
  // Gemini expands `$GEMINI_*` placeholders in hook commands before the shell sees them.
  if (output.path.includes('$')) {
    return {}
  }
  const settings = command.artifacts.track(
    'gemini-resident-primer-settings',
    await createAgentLaunchArtifactFile(
      command.artifactRoot,
      'opencove-gemini-defaults-',
      'system-defaults.json',
      JSON.stringify({
        hooks: {
          SessionStart: [
            {
              hooks: [
                {
                  name: 'opencove-resident-primer',
                  type: 'command',
                  command: `cat -- ${quotePosixShell(output.path)}`,
                  timeout: 3_000,
                },
              ],
            },
          ],
        },
      }),
    ),
  )
  return { [GEMINI_SYSTEM_DEFAULTS]: settings.path }
}
