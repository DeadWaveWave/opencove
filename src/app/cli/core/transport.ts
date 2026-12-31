import { taskClaimErrorPresentation } from '../../../shared/errors/taskClaimError'
import { clientFeaturesForOperation } from '../../../shared/contracts/controlSurface/clientFeatures'
import {
  askForFileContent,
  decodeFileBytes,
  readResponseText,
  readsFileContent,
} from '../../../shared/contracts/controlSurface/fileContent'
import { agentSpawnErrorPresentation } from '../../../shared/errors/agentSpawnError'
import { isConnectionRefused } from '../../../shared/errors/connectionRefused'
import { readUnknownOutcome, unknownOutcomeDetails } from '../../../shared/errors/unknownOutcome'
import { isPromptDeliveryResult, normalizePromptDeliveryResult } from './promptTransport'
import {
  agentPromptErrorPresentation,
  promptValidationPresentation,
  promptUnknownRecovery,
} from '../../../shared/errors/agentPromptError'
import { isAppErrorDescriptor, formatAppErrorMessage } from '../../../shared/errors/appError'
import { nodeParentErrorPresentation } from '../../../shared/errors/nodeParentError'
import { nodeTargetChangedPresentation } from '../../../shared/errors/nodeTargetChangedError'
import { CONTROL_SURFACE_PROTOCOL_VERSION } from '../../../shared/contracts/controlSurface/protocol'
import { CLIENT_VERSION_HEADERS } from '../../../shared/contracts/controlSurface/clientVersion'
import type { Connection } from './context'
import { get } from './render'
import type { ErrorTarget, OptionSpec } from './command'
import { CliError, inputChoiceIssues, inputErrorMessage, validationError } from './errors'
import { shellWord } from './shellWord'
import { authorizationError } from './authorizationError'
import { initialPromptErrorPresentation } from '../../../shared/errors/initialPromptFeedback'
/** The node an `agent.prompt` request addressed, when it named one. */
function promptNodeId(payload: unknown): string | undefined {
  const nodeId = (payload as { nodeId?: unknown } | null)?.nodeId
  return typeof nodeId === 'string' && nodeId ? nodeId : undefined
}

/** The hint of a command that may have been applied although no answer came back. */
export const COMMAND_OUTCOME_UNKNOWN_HINT =
  'The Worker may have applied this request: read the current state before sending it again.'

/**
 * Whether a request reached the Worker with no answer about what it did: `details.outcome` (any
 * command) or `details.deliveryOutcome` (agent.prompt) is `unknown`. Such a failure must not be
 * reported as "nothing happened"; only the same request with the same identity is safe to repeat.
 */
export function outcomeUnknown(error: unknown): boolean {
  if (!(error instanceof CliError)) {
    return false
  }
  const details = error.details as { deliveryOutcome?: unknown } | undefined
  return readUnknownOutcome(error) !== null || details?.deliveryOutcome === 'unknown'
}

/**
 * Whether the answer was lost between Home and the Worker that does the work. Home cannot recognise
 * such a request when it is asked again, so repeating it, even with the same identity, may do it twice.
 */
export function answerLostBehindHome(error: unknown): boolean {
  return error instanceof CliError && readUnknownOutcome(error)?.lostAnswer === 'home_to_worker'
}

export async function invoke(
  connection: Connection,
  request: { kind: string; id: string; payload: unknown },
  options: {
    timeoutMs: number
    /** The caller chose the limit: a read of file content keeps it for the whole request too. */
    timeoutIsTotal?: boolean
    fetch?: typeof fetch
    signal?: AbortSignal
    errorTargets?: ErrorTarget[]
    inputOptions?: Record<string, OptionSpec>
  },
) {
  const prompt = request.id === 'agent.prompt'
  // A command whose answer is lost may still have been applied (agent.prompt has its own marker).
  const mutation = request.kind === 'command' && !prompt
  let dispatched = false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs)
  const interrupt = () => controller.abort()
  options.signal?.addEventListener('abort', interrupt, { once: true })
  if (options.signal?.aborted) {
    controller.abort()
  }
  try {
    if (options.signal?.aborted) {
      throw new CliError('cli.interrupted', 130, 'Interrupted')
    }
    dispatched = true
    const response = await (options.fetch ?? fetch)(`${connection.endpoint}/invoke`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${connection.token}`,
        'content-type': 'application/json',
        'x-opencove-protocol': String(CONTROL_SURFACE_PROTOCOL_VERSION),
        ...CLIENT_VERSION_HEADERS,
      },
      body: JSON.stringify(
        askForFileContent({ ...request, clientFeatures: clientFeaturesForOperation(request.id) }),
      ),
      signal: controller.signal,
    })
    const authStatus = [401, 403].includes(response.status)
    const answer =
      readsFileContent(request.id) && !options.timeoutIsTotal
        ? readResponseText(response, () => timer.refresh()).then(text => JSON.parse(text))
        : response.json()
    const result = await answer.catch(error => {
      if (authStatus) {
        return undefined
      }
      throw error
    })
    const authError = authorizationError(response.status, result?.error)
    if (authError) {
      throw authError
    }
    if (result?.ok === false) {
      const error = result.error ?? {}
      const initialPrompt = initialPromptErrorPresentation(error)
      if (initialPrompt) {
        throw new CliError(error.code, 2, initialPrompt.message, initialPrompt.hint, error.details)
      }
      const parent = nodeParentErrorPresentation(error)
      if (parent) {
        throw new CliError(error.code, 1, parent.message, parent.hint, error.details)
      }
      if (prompt && !isAppErrorDescriptor(error)) {
        throw new CliError('transport.invalid_response', 1, 'Invalid control surface response')
      }
      const unknownHandler = `Unknown control surface ${request.kind}: ${request.id}`
      if (
        error.code === 'common.invalid_input' &&
        (request.kind === 'query' || request.kind === 'command') &&
        (error.debugMessage === unknownHandler || error.debugMessage === `Error: ${unknownHandler}`)
      ) {
        throw new CliError(
          error.code,
          5,
          `The connected OpenCove Worker is older than this CLI and does not support ${request.id}. Restart or update OpenCove.`,
          undefined,
          error.details,
          // Capability negotiation still needs the canonical diagnostic.
          unknownHandler,
        )
      }
      if (prompt && error.code === 'common.invalid_input') {
        const text = promptValidationPresentation(error.details)
        throw new CliError(
          error.code,
          2,
          text.message,
          text.hint,
          error.details,
          error.debugMessage,
        )
      }
      const serverIssues = error.details?.issues
      const choices =
        error.code === 'common.invalid_input' &&
        (!Array.isArray(serverIssues) || !serverIssues.length)
          ? inputChoiceIssues(request.payload, options.inputOptions)
          : []
      const issues = choices.length ? choices : serverIssues
      if (Array.isArray(issues)) {
        const formatted = validationError(
          request.id,
          issues,
          2,
          error.code ?? 'common.invalid_input',
          request.payload,
        )
        formatted.details = { ...error.details, issues }
        throw formatted
      }
      const target = options.errorTargets?.find(
        candidate =>
          candidate.codes.includes(error.code) &&
          Object.values(candidate.fields).some(path => get(request.payload, path) !== undefined),
      )
      const targetDetails = target
        ? Object.fromEntries(
            Object.entries(target.fields)
              .map(([key, path]) => [key, get(request.payload, path)])
              .filter(([, value]) => value !== undefined),
          )
        : {}
      // Asked and not answered is no fact about the target: the sentence says what is not known.
      const unanswered = !prompt && readUnknownOutcome(error) !== null
      const targetAction = String(error.code).endsWith('.not_found')
        ? 'was not found'
        : String(error.code).endsWith('.unavailable')
          ? 'is unavailable'
          : String(error.code).endsWith('.unsupported_operation')
            ? 'does not support this operation'
            : undefined
      const claim = taskClaimErrorPresentation(error)
      const spawn = agentSpawnErrorPresentation(error)
      // The Worker found a target that no longer is what the request selected it by (converted,
      // moved, renamed or in another state since the caller read it): its own sentence, what
      // changed, and the read of the node as it is.
      const changed = nodeTargetChangedPresentation(error)
      const targetChanged = changed
        ? {
            message: error.debugMessage ?? formatAppErrorMessage(error),
            hint: changed.hint,
            next: [`opencove node get --node ${shellWord(changed.nodeId)}`],
          }
        : undefined
      const promptError =
        prompt && isAppErrorDescriptor(error) ? agentPromptErrorPresentation(error) : undefined
      // The Worker that has the target did not answer the one that was asked.
      const timedOut = error.code === 'worker.request_timeout'
      const attemptsKnown =
        typeof error.details?.pasteDispatchAttempted === 'boolean' &&
        typeof error.details?.submitDispatchAttempted === 'boolean'
      throw new CliError(
        error.code ?? 'operation.failed',
        timedOut ||
          error.code === 'agent.prompt_timeout' ||
          (request.id === 'agent.prompt' && error.details?.reason === 'deadline')
          ? 124
          : error.code === 'common.invalid_input'
            ? 2
            : error.code === 'common.protocol_incompatible'
              ? 5
              : error.code === 'space.ambiguous'
                ? 6
                : 1,
        // agent.prompt renders its own recovery text; other commands keep target-aware messages.
        claim?.message ??
          spawn?.message ??
          targetChanged?.message ??
          (prompt
            ? (promptError?.message ??
              (!attemptsKnown
                ? 'Prompt delivery failed. The outcome is unknown.'
                : formatAppErrorMessage(error)))
            : unanswered && error.code === 'worker.unavailable'
              ? 'The other Worker was asked and gave no answer: it is not known whether the change was made.'
              : target?.entity && targetAction
                ? `${target.entity} ${JSON.stringify(Object.values(targetDetails)[0])} ${targetAction}`
                : error.code === 'common.invalid_input'
                  ? // A refusal with its own reason is already a full sentence for the caller.
                    typeof error.details?.reason === 'string' && error.debugMessage
                    ? error.debugMessage
                    : inputErrorMessage(request.id, error.debugMessage)
                  : // Never print a bare code: every AppErrorCode has a sentence.
                    (error.debugMessage ??
                    (error.code ? formatAppErrorMessage(error) : 'Operation failed'))),
        claim?.hint ??
          spawn?.hint ??
          targetChanged?.hint ??
          (prompt
            ? (promptError?.hint ?? promptUnknownRecovery)
            : error.code === 'common.approved_path_required'
              ? 'Use a path inside an approved root: a project folder or one of its mounts (the next commands list them).'
              : unanswered
                ? COMMAND_OUTCOME_UNKNOWN_HINT
                : target
                  ? 'List the available targets with the next command.'
                  : undefined),
        prompt && !attemptsKnown
          ? { ...error.details, deliveryOutcome: 'unknown' }
          : target
            ? { ...error.details, ...targetDetails }
            : error.details,
        prompt ? error.debugMessage : undefined,
        targetChanged
          ? targetChanged.next
          : prompt && error.details?.reason === 'not_running' && promptNodeId(request.payload)
            ? [`opencove agent get --node ${shellWord(promptNodeId(request.payload)!)}`]
            : !prompt && target && !unanswered
              ? [target.listCommand]
              : error.code === 'common.approved_path_required'
                ? ['opencove mount list', 'opencove project list']
                : undefined,
      )
    }
    if (!response.ok || result?.ok !== true || (prompt && !isPromptDeliveryResult(result.value))) {
      throw new CliError('transport.invalid_response', 1, 'Invalid control surface response')
    }
    // The bytes of a file as a Uint8Array; `api call` decides how they are printed.
    return prompt
      ? normalizePromptDeliveryResult(result.value)
      : decodeFileBytes(request.id, result).value
  } catch (error) {
    if (options.signal?.aborted) {
      if (prompt) {
        throw new CliError(
          'cli.interrupted',
          130,
          dispatched
            ? 'Prompt delivery was interrupted. The outcome is unknown.'
            : 'Interrupted before delivery began. Nothing was sent.',
          dispatched ? promptUnknownRecovery : 'Retry when ready.',
          dispatched ? { deliveryOutcome: 'unknown' } : undefined,
        )
      }
      // Interrupted after it was sent: the Worker may still apply it, so nothing says it did not.
      const sent = mutation && dispatched
      throw new CliError(
        'cli.interrupted',
        130,
        'Interrupted',
        sent ? COMMAND_OUTCOME_UNKNOWN_HINT : undefined,
        sent ? unknownOutcomeDetails('cli_to_home') : undefined,
      )
    }
    if (error instanceof CliError) {
      if (!prompt) {
        throw mutation && error.code === 'transport.invalid_response'
          ? new CliError(
              error.code,
              error.exitCode,
              error.message,
              error.hint ?? COMMAND_OUTCOME_UNKNOWN_HINT,
              {
                ...(error.details as object | undefined),
                ...unknownOutcomeDetails('cli_to_home'),
              },
              error.debugMessage,
              error.next,
            )
          : error
      }
      if (error.code !== 'transport.invalid_response') {
        throw error
      }
      throw new CliError(
        error.code,
        error.exitCode,
        'OpenCove returned an invalid delivery response. The outcome is unknown.',
        promptUnknownRecovery,
        { deliveryOutcome: 'unknown' },
      )
    }
    if (controller.signal.aborted) {
      throw new CliError(
        'transport.timeout',
        124,
        request.id === 'agent.prompt'
          ? 'Timed out waiting for the delivery result. The outcome is unknown.'
          : 'Request timed out',
        prompt ? promptUnknownRecovery : mutation ? COMMAND_OUTCOME_UNKNOWN_HINT : undefined,
        prompt
          ? { deliveryOutcome: 'unknown' }
          : request.kind === 'query'
            ? { reason: 'read_timeout' }
            : mutation
              ? unknownOutcomeDetails('cli_to_home')
              : undefined,
      )
    }
    // A refused connection sent nothing; any other failure may have reached the Worker.
    const refused = isConnectionRefused(error)
    throw new CliError(
      'context.unreachable',
      3,
      prompt
        ? `Could not obtain a delivery result from OpenCove at ${connection.endpoint}. The outcome is unknown.`
        : `OpenCove endpoint ${connection.endpoint} is unreachable.`,
      request.id === 'agent.prompt'
        ? promptUnknownRecovery
        : mutation && !refused
          ? COMMAND_OUTCOME_UNKNOWN_HINT
          : 'Check the endpoint URL and ensure the OpenCove app or worker is running.',
      {
        endpoint: connection.endpoint,
        ...(prompt
          ? { deliveryOutcome: 'unknown' }
          : request.kind === 'query' && refused
            ? { reason: 'connection_refused' }
            : mutation && !refused
              ? unknownOutcomeDetails('cli_to_home')
              : {}),
      },
    )
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', interrupt)
  }
}
