import { taskMutationAccessErrorPresentation } from '@shared/errors/taskMutationAccessError'
import { taskClaimErrorPresentation } from '@shared/errors/taskClaimError'
import type { AgentProvider } from '@contexts/settings/domain/agentSettings'
import { agentSpawnErrorPresentation } from '@shared/errors/agentSpawnError'
import { nodeParentErrorPresentation } from '@shared/errors/nodeParentError'
import { newerDocumentErrorPresentation } from '@shared/errors/newerDocumentError'
import { initialPromptErrorPresentation } from '@shared/errors/initialPromptFeedback'
import { getActiveUiLanguage, translate } from '@app/renderer/i18n'
import {
  isOutcomeUnknown,
  unansweredRequestMessageKey,
} from '@shared/errors/unansweredRequestMessage'
import { outsideMountMessageKey } from '@shared/errors/terminalSpawnError'
import { readWorkerTooOld, translateWorkerTooOld } from '@shared/errors/workerTooOldError'
import {
  formatAppErrorMessage,
  isAppErrorDescriptor,
  OpenCoveAppError,
} from '@shared/errors/appError'

const relativeTimeFormatterByLanguage = new Map<string, Intl.RelativeTimeFormat>()
const dateTimeFormatterByLanguage = new Map<string, Intl.DateTimeFormat>()

function getRelativeTimeFormatter(language: string): Intl.RelativeTimeFormat {
  const cached = relativeTimeFormatterByLanguage.get(language)
  if (cached) {
    return cached
  }

  const formatter = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
  relativeTimeFormatterByLanguage.set(language, formatter)
  return formatter
}

function getDateTimeFormatter(language: string): Intl.DateTimeFormat {
  const cached = dateTimeFormatterByLanguage.get(language)
  if (cached) {
    return cached
  }

  const formatter = new Intl.DateTimeFormat(language, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
  dateTimeFormatterByLanguage.set(language, formatter)
  return formatter
}

export function toErrorMessage(error: unknown): string {
  const unansweredKey = unansweredRequestMessageKey(error)
  if (unansweredKey) {
    return translate(unansweredKey)
  }
  const workerTooOld = readWorkerTooOld(error)
  if (workerTooOld) {
    return translateWorkerTooOld(workerTooOld, translate)
  }
  if (error instanceof OpenCoveAppError || isAppErrorDescriptor(error)) {
    const initialPrompt = initialPromptErrorPresentation(error)
    if (initialPrompt) {
      const options = { token: initialPrompt.token }
      return `${translate(`messages.${initialPrompt.key}`, options)} ${translate(`messages.${initialPrompt.key}Hint`, options)}`
    }
    const outsideMountKey = outsideMountMessageKey(error)
    if (outsideMountKey) {
      return translate(outsideMountKey)
    }
    if (error.code === 'worker.unavailable') {
      return translate('messages.workerUnavailable')
    }
    if (error.code === 'common.invalid_input') {
      const reason = (error.details as { reason?: string } | undefined)?.reason
      if (reason === 'initial_prompt_contains_nul') {
        return translate('messages.initialPromptContainsNul')
      }
      if (reason === 'invalid_spawn_arguments') {
        return translate('messages.invalidSpawnArguments')
      }
      if (reason === 'wsl_arguments_unsupported') {
        return translate('messages.wslArgumentsUnsupported')
      }
    }
    if (
      (error.details as { reason?: string } | undefined)?.reason === 'initial_prompt_unsupported' &&
      error.code === 'common.invalid_input'
    ) {
      return translate('messages.initialPromptUnsupported')
    }
    if (
      error.code === 'common.invalid_input' &&
      (error.details as { reason?: string } | undefined)?.reason === 'invalid_spawn_environment'
    ) {
      return translate('messages.invalidSpawnEnvironment')
    }
    if (error.code === 'agent.managed_launch_commit_failed') {
      return translate('messages.managedAgentLaunchUncertain')
    }
    if (error.code === 'agent.managed_launch_rejected') {
      const details = error.details as { reason?: string } | undefined
      return translate(
        details?.reason === 'resumeBindingDrainExpired'
          ? 'messages.managedAgentClearSaveUnconfirmed'
          : details?.reason === 'clientUpgradeRequired'
            ? 'messages.managedAgentClientUpgradeRequired'
            : /* @compat managed-claude-paused-worker */ details?.reason === 'writesDisabled'
              ? 'messages.managedAgentWritesDisabled'
              : details?.reason === 'resumeUnavailable'
                ? 'messages.managedAgentResumeUnavailable'
                : 'messages.managedAgentChanged',
      )
    }
    const spawn = agentSpawnErrorPresentation(error)
    if (spawn) {
      return `${translate(`messages.${spawn.key}`)} ${translate(`messages.${spawn.key}Hint`)}`
    }
    if (taskMutationAccessErrorPresentation(error)) {
      return `${translate('messages.taskAgentAccess')} ${translate('messages.taskAgentAccessHint')}`
    }
    const claim = taskClaimErrorPresentation(error)
    if (claim) {
      return `${translate('messages.taskAlreadyClaimed', { holder: claim.holder })} ${translate('messages.taskAlreadyClaimedHint')}`
    }
    const parent = nodeParentErrorPresentation(error)
    if (parent) {
      return `${translate(`messages.${parent.key}`)} ${translate(`messages.${parent.key}Hint`)}`
    }
    const newerDocument = newerDocumentErrorPresentation(error)
    if (newerDocument) {
      return translate(
        newerDocument.part === 'windowType'
          ? 'messages.newerDocumentWindowType'
          : 'messages.newerDocumentAgent',
        { name: newerDocument.name },
      )
    }
    if (error.code === 'persistence.owned_node_identity_conflict') {
      return translate('messages.managedAgentChanged')
    }
  }
  if (error instanceof OpenCoveAppError) {
    if (error.code === 'worker.stop_not_owned') {
      return translate('common.workerStopNotOwned')
    }
    if (error.code === 'worker.external_owner_unreachable') {
      return translate('common.workerExternalOwnerUnreachable')
    }
    if (error.code === 'terminal.runtime_not_ready') {
      return translate('common.terminalRuntimeNotReady')
    }
    return formatAppErrorMessage(error)
  }

  if (isAppErrorDescriptor(error)) {
    if (error.code === 'worker.stop_not_owned') {
      return translate('common.workerStopNotOwned')
    }
    if (error.code === 'worker.external_owner_unreachable') {
      return translate('common.workerExternalOwnerUnreachable')
    }
    if (error.code === 'terminal.runtime_not_ready') {
      return translate('common.terminalRuntimeNotReady')
    }
    return formatAppErrorMessage(error)
  }

  if (error instanceof Error && error.message) {
    return error.message
  }

  if (typeof error === 'string' && error.length > 0) {
    return error
  }

  return translate('common.unknownError')
}

/**
 * The message for an action that failed: `sentence` names the action and gets the reason. When it is not
 * known what became of the action, the reason stands alone: "… failed" would contradict it.
 */
export function toFailureMessage(error: unknown, sentence: (message: string) => string): string {
  const message = toErrorMessage(error)
  return isOutcomeUnknown(error) ? message : sentence(message)
}

export function toAgentNodeTitle(provider: AgentProvider, model: string | null): string {
  const providerTitle = provider === 'claude-code' ? 'claude' : provider
  return `${providerTitle} · ${model ?? translate('common.defaultModel')}`
}

export function toLocalDateTime(iso: string | null): string {
  const formatter = getDateTimeFormatter(getActiveUiLanguage())

  if (!iso) {
    return formatter.format(Date.now())
  }

  const timestamp = Date.parse(iso)
  if (Number.isNaN(timestamp)) {
    return iso
  }

  return formatter.format(timestamp)
}

export function toRelativeTime(iso: string | null): string {
  const formatter = getRelativeTimeFormatter(getActiveUiLanguage())

  if (!iso) {
    return formatter.format(0, 'second')
  }

  const timestamp = Date.parse(iso)
  if (Number.isNaN(timestamp)) {
    return formatter.format(0, 'second')
  }

  const deltaSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (deltaSeconds < 60) {
    return formatter.format(0, 'second')
  }

  if (deltaSeconds < 3600) {
    return formatter.format(-Math.floor(deltaSeconds / 60), 'minute')
  }

  if (deltaSeconds < 86400) {
    return formatter.format(-Math.floor(deltaSeconds / 3600), 'hour')
  }

  return formatter.format(-Math.floor(deltaSeconds / 86400), 'day')
}
