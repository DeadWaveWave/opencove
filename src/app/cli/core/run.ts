import { presentDryRun, takesDryRun } from './dryRun'
import { madeRoomNotice } from './madeRoom'
import { callerWords } from './callerWords'
import { abortable } from './streamLifetime'
import { requireWorkerOperation } from './operationDiscovery'
import { unknownOperation } from './operationErrors'
import { validateUriInputs } from './uriInputs'
import { nodeFieldNotice } from './nodeFields'
import { listFieldNotice } from './fieldAdvice'
import { listLimitNotice, cappedListNotice } from './listOutput'
import { promptValidationPresentation } from '../../../shared/errors/agentPromptError'
import { commands } from '../commands'
import { getControlSurfaceOperation } from '../../../shared/contracts/controlSurface/operations'
import { describeInputIssues } from '../../../shared/contracts/controlSurface/operations/inputIssues'
import {
  canonicalWords,
  commandHelpNext,
  commandWords,
  globalArgv,
  globals,
  parseCommand,
} from './args'
import {
  knownGroupDepth,
  looseArgs,
  resolveCommandPath,
  singularFirstNoun,
  guessedCommand,
  unknownCommandError,
} from './commandResolution'
import { CliError, inputErrorMessage, printError, usage, validationError } from './errors'
import { resolveConnection } from './context'
import { invoke } from './transport'
import { get, rawRenderSpec, render, validateRenderOptions } from './render'
import { renderText } from './outputForms'
import { help } from './help'
import { topicHelp } from './helpTopics'
import type { CliIo } from './io'
import type { Command, OperationId } from './command'
import { version } from '../../../../package.json'
import { resolveSelectors } from './selectors'
import { requireNodeNearPlacement } from './nodeNearPlacement'
import { requireBoundedAgentSpawningForRequest } from './boundedAgentSpawning'
import { sessionIdentity, selfUnavailable } from './identity'
import { withIncludingSelfNext } from './includingSelf'
import { canonicalLine, withPreviewNext } from './previewNext'
import { resultIntentNext, withIntentNext, type CallerIntent } from './intentNext'
import { closedIo, withAcceptedNext, type LineRefusal } from './acceptedNext'
import { withSelectorNext } from './selectorMisses'
import { withScopeNext } from '../commands/listScope'
import { wireFeatureGate } from './wireFeatures'
import { withRefusedCreateNext } from './createRefusal'
import { renderNextIn, shellFlavour } from './shellFlavour'
import { visibleText } from './visibleText'
import type { ZodType } from 'zod'

/**
 * The part of an operation the CLI validates with. Narrowing to this view keeps the call path
 * independent of the registry's full union, which grows past what TypeScript can represent.
 */
type CliOperation = {
  kind: 'query' | 'command'
  input: ZodType
  normalize(wire: never): unknown
}

/**
 * The operations whose input the CLI refuses with the Worker's `common.invalid_input`; every other
 * one answers `cli.usage`. Scripts branch on both codes.
 */
const WORKER_CODED_INPUTS = new Set([
  'canvas.focus',
  'node.create',
  'node.delete',
  'node.get',
  'node.list',
  'node.update',
])

/**
 * -q prints the new ID alone; a result without one (a dry run creates nothing) prints nothing, and
 * so does a write that makes no ID. Notices and errors still reach stderr.
 */
function quietId(id: unknown): string {
  return id === undefined || id === null ? '' : `${String(id)}\n`
}

/**
 * A notice is one line. A newline that data carried into it (a title, a Worker sentence) is shown
 * as `\n`, so it cannot begin a line that reads as one of the CLI's own.
 */
function noticeLine(io: CliIo, text: string) {
  io.stderr.write(visibleText(text) + '\n')
}

/**
 * -q silences stdout only. The facts that the unprinted result would have shown — its warnings and
 * the targets that failed — still reach stderr, one line each.
 */
export function quietFacts(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return []
  }
  const record = value as Record<string, unknown>
  const lines: string[] = []
  const warnings = Array.isArray(record.warnings)
    ? record.warnings.filter((item): item is string => typeof item === 'string' && item !== '')
    : []
  if (warnings.length) {
    lines.push(`Warning: ${warnings.join('; ')}`)
  }
  const failed = typeof record.failed === 'number' ? record.failed : 0
  if (failed > 0) {
    const rows = Array.isArray(record.results) ? record.results : []
    const reasons = rows
      .filter(row => row && typeof row === 'object' && (row as { ok?: unknown }).ok === false)
      .map(row => {
        const { target, node, error } = row as {
          target?: unknown
          node?: { title?: unknown }
          error?: { message?: unknown }
        }
        const name = typeof node?.title === 'string' && node.title ? node.title : String(target)
        return typeof error?.message === 'string' ? `${name}: ${error.message}` : name
      })
    lines.push(`${failed} ${failed === 1 ? 'target' : 'targets'} failed: ${reasons.join('; ')}`)
  }
  return lines
}

function commandForOperation(id: string) {
  return commands.find(c => c.operation === id || c.operationAliases?.includes(id as OperationId))
}

/**
 * Everything the CLI writes to stderr passes one gate: control characters other than newline and
 * tab become visible escapes, so no title, path or line of terminal output that reaches a notice
 * or an error can drive the caller's terminal. The escapes are JSON's own (`\u001b`), so an error
 * object stays the same JSON.
 */
function guardedStderr(io: CliIo): CliIo {
  const stderr: CliIo['stderr'] = {
    write: text => io.stderr.write(visibleText(text, { keepLines: true })),
    get isTTY() {
      return io.stderr.isTTY
    },
  }
  // A copy with the same live properties (getters included), so spreading it still works.
  return Object.create(Object.getPrototypeOf(io), {
    ...Object.getOwnPropertyDescriptors(io),
    stderr: { value: stderr, enumerable: true, writable: true, configurable: true },
  }) as CliIo
}

export function run(argv: string[], io: CliIo): Promise<number> {
  return runGuarded(argv, guardedStderr(io))
}

/**
 * A run that only checks a line: it goes through everything a run settles before it connects
 * (the parse, the command's own rules, the input the operation takes) and ends there, keeping
 * the refusal instead of printing it. Nothing is sent or started.
 */
interface LineCheck {
  refusal?: CliError
  /** The command the refused line names, when it names one. */
  path?: readonly string[]
}

/** What this CLI answers a printed line with before it would connect; undefined when it takes it. */
async function ownRefusal(words: readonly string[], io: CliIo): Promise<LineRefusal | undefined> {
  const check: LineCheck = {}
  const closed = closedIo(io)
  const code = await runGuarded(words.slice(1), closed.io, check)
  return code === 2 && !closed.asked() && check.refusal
    ? { message: check.refusal.message, help: check.path && commandHelpNext(check.path)[0] }
    : undefined
}

/** Every `next` leaves the process in its one spelling; see `canonicalLine`. */
const canonicalNext = (line: string) => canonicalLine(line, commands)

async function runGuarded(argv: string[], io: CliIo, check?: LineCheck): Promise<number> {
  // Every `next` is rebuilt from these words: the caller's command without its credential.
  let nextWords = callerWords(argv)
  let json = false,
    promptCommand = false,
    invokeStarted = false,
    mutationStarted = false,
    creates = false
  let scope: { dispose(): void } | undefined
  let resolved: Command | undefined
  let intent: CallerIntent | undefined
  try {
    const specs = { ...globals, ...Object.assign({}, ...commands.map(c => c.options)) }
    const words = commandWords(argv, specs)
    // Resolve the command before parsing its options: an unknown command is reported as such,
    // never as an unknown option of a command that does not exist.
    const command = resolveCommandPath(commands, words)
    resolved = command
    if (command) {
      // Read as this command reads them, so a value that looks like a flag is never taken for one.
      nextWords = canonicalWords(nextWords, { ...globals, ...command.options }, command)
    }
    promptCommand = words[0] === 'agent' && words[1] === 'prompt'
    const globalOptions = await parseCommand(
      globalArgv(argv, specs),
      {
        path: command?.path ?? [],
        summary: '',
        connect: false,
        ...(command?.options?.timeout ? { options: { timeout: command.options.timeout } } : {}),
        ...(words[0] === 'agent' && words[1] === 'prompt'
          ? { operation: 'agent.prompt' as const }
          : {}),
      },
      io,
    )
    json = globalOptions.options.output === 'json'
    if (!command) {
      if (globalOptions.options.version) {
        io.stdout.write(version + '\n')
        return 0
      }
      if (!words.length) {
        // The root keeps strict parsing: "opencove --bogus" is an unknown option of opencove.
        const parsed = await parseCommand(argv, { path: [], summary: '', connect: false }, io)
        io.stdout.write(help(commands, []))
        return parsed.options.help ? 0 : 2
      }
      if (words[0] === 'help') {
        return await helpWord(argv, words.slice(1), io, check)
      }
      if (globalOptions.options.help && knownGroupDepth(commands, words) === words.length) {
        io.stdout.write(help(commands, words))
        return 0
      }
      const guessed = guessedCommand(
        commands,
        words,
        pathLength => looseArgs(argv, specs, pathLength),
        new Set(Object.keys(globals)),
      )
      if (guessed) {
        io.stderr.write(
          `Ran "opencove ${guessed.path.join(' ')}" (${
            // "canvas focus" exists, but only with a name: an option named the kind instead.
            commands.some(c => c.wordRequired && c.path.join(' ') === guessed.typed.join(' '))
              ? 'the option names the kind'
              : `there is no "${guessed.typed.join(' ')}"`
          }).\n`,
        )
        return await runGuarded(guessed.argv, io, check)
      }
      throw unknownCommandError(
        commands,
        words,
        pathLength => looseArgs(nextWords, specs, pathLength),
        new Set(Object.keys(globals)),
      )
    }
    const args = await parseCommand(argv, command, io)
    json = args.options.output === 'json'
    intent = {
      command,
      typed: Object.fromEntries(
        Object.entries(args.options).filter(([key]) => args.explicitOptions?.has(key)),
      ),
      current: args.options,
    }
    if (args.options.help) {
      io.stdout.write(help(commands, command.path))
      return 0
    }
    command.validateBeforeConnect?.(args, io.env)
    const execution = check ? undefined : command.executionScope?.(args, io)
    if (execution) {
      scope = execution
      io = execution.io
    }
    const prepared = await command.prepare?.(args, io)
    let input = command.buildInput?.(args, io.env)
    const id =
      command.path.join(' ') === 'api call'
        ? args.positionals[0]
        : (command.selectOperation?.(args) ?? command.operation)
    const operation = (id ? getControlSurfaceOperation(id) : undefined) as CliOperation | undefined
    creates = id === 'node.create'
    if (creates) {
      // A create has no targets to look up: its --space is where the new node goes.
      intent = undefined
    }
    if (id && !operation) {
      unknownOperation(id)
    }
    if (
      command.path.join(' ') === 'api schema' &&
      !getControlSurfaceOperation(args.positionals[0])
    ) {
      unknownOperation(args.positionals[0])
    }
    if (id) {
      validateUriInputs(id, input)
    }
    // The registry describes inputs, not guaranteed result fields. Fail before mutations
    // rather than discover an invalid projection after their effects have completed.
    if (
      ((command.rawQueryFields && operation?.kind === 'command') ||
        (command.stream && !command.streamProjection) ||
        ((operation?.kind === 'command' || command.mutation) && !command.render?.fields)) &&
      args.options.fields !== undefined
    ) {
      usage(
        '--fields is unavailable for mutation operations',
        command.render?.unavailable ??
          'Generic commands cannot validate output paths before writing. Omit --fields to receive the complete result.',
      )
    }
    const renderSpec =
      command.selectRender?.(args) ??
      (command.rawQueryFields ? rawRenderSpec(commandForOperation(id!)?.render) : command.render)
    validateRenderOptions(args.options, renderSpec, nextWords, { path: command.path, commands })
    if (operation && !command.serverValidation) {
      try {
        const validation = operation.input.safeParse(input)
        if (!validation.success) {
          throw validationError(
            id!,
            describeInputIssues(operation.input, input, validation.error),
            2,
            WORKER_CODED_INPUTS.has(id!) ? 'common.invalid_input' : 'cli.usage',
            input,
          )
        }
        const parsed = validation.data
        operation.normalize(parsed as never)
        input = parsed
      } catch (error) {
        if (error instanceof CliError) {
          throw error
        }
        if (
          error &&
          typeof error === 'object' &&
          'details' in error &&
          error.details &&
          typeof error.details === 'object' &&
          'issues' in error.details &&
          Array.isArray(error.details.issues)
        ) {
          if (id === 'agent.prompt') {
            const text = promptValidationPresentation(error.details)
            throw new CliError('common.invalid_input', 2, text.message, text.hint, error.details)
          }
          throw validationError(id!, error.details.issues, 2, 'common.invalid_input', input)
        }
        if (
          error &&
          typeof error === 'object' &&
          'issues' in error &&
          Array.isArray(error.issues)
        ) {
          throw validationError(id!, error.issues, 2, 'cli.usage', input)
        }
        if (
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'common.invalid_input'
        ) {
          usage(
            inputErrorMessage(
              id!,
              'debugMessage' in error && typeof error.debugMessage === 'string'
                ? error.debugMessage
                : undefined,
            ),
          )
        }
        usage(error instanceof Error ? error.message : String(error))
      }
    }
    for (const [key, spec] of Object.entries(command.options ?? {})) {
      // Batch node failures belong to the command's per-target resolver. Single
      // targets and other selector kinds retain the early identity preflight.
      const deferredBatchNode =
        command.resolveInExecute &&
        spec.selector === 'node' &&
        [args.options[key]].flat().length > 1
      if (
        !deferredBatchNode &&
        spec.selector &&
        [args.options[key]].flat().includes('@self') &&
        io.env.OPENCOVE_ENV !== '1' &&
        !args.options.token &&
        !io.env.OPENCOVE_CONTROL_TOKEN
      ) {
        selfUnavailable(spec.selector)
      }
    }
    if (check) {
      // Everything the CLI checks on its own is done: the next step would connect.
      return 0
    }
    for (const [key, spec] of Object.entries(command.options ?? {})) {
      if (spec.retired && args.explicitOptions.has(key)) {
        noticeLine(io, spec.retired)
      }
    }
    let result: unknown
    try {
      const needsConnection =
        command.connect ||
        (['api ops', 'api schema'].includes(command.path.join(' ')) && io.env.OPENCOVE_ENV === '1')
      const connection = needsConnection
        ? await (io.signal && command.recoverPreflight && prepared !== undefined
            ? abortable(resolveConnection(args.options, io), io.signal)
            : resolveConnection(args.options, io))
        : undefined
      if (connection) {
        // The --timeout of a command that waits is its own budget, not one of a request.
        const ownTimeout = command.options?.timeout ? undefined : args.options.timeout
        const timeoutMs = Number(args.options['request-timeout'] ?? ownTimeout ?? 20000)
        await io.requireSupportedWorker?.(connection, io, timeoutMs)
      }
      // Selector reads and the final query share a per-run snapshot. A write ends
      // that snapshot so a later read cannot reuse data from before its effects.
      const reads = new Map<string, Promise<unknown>>()
      const call = async (
        operationId: OperationId,
        payload: unknown,
        callOptions?: {
          fresh?: boolean
          signal?: AbortSignal
          timeoutMs?: number
          onDispatch?: () => void
        },
      ) => {
        const op = getControlSurfaceOperation(operationId)!
        if (!connection) {
          throw new CliError('context.unreachable', 3, 'No connection')
        }
        await requireWireFeatures(operationId, payload)
        await requireNodeNearPlacement(operationId, payload, call)
        await requireBoundedAgentSpawningForRequest(operationId, payload, identity, call)
        if (commandForOperation(operationId)?.requireOperationDiscovery) {
          await requireWorkerOperation(call, operationId)
        }
        const key = JSON.stringify([operationId, payload])
        if (op.kind === 'command') {
          mutationStarted = true
          callOptions?.onDispatch?.()
          reads.clear()
        } else if (!callOptions?.fresh && reads.has(key)) {
          return reads.get(key)!
        }
        if (operationId === 'agent.prompt') {
          invokeStarted = true
        }
        const pending = invoke(
          connection,
          { kind: op.kind, id: operationId, payload },
          {
            timeoutMs:
              callOptions?.timeoutMs ??
              (operationId === 'agent.prompt'
                ? Number((payload as { timeoutMs?: number }).timeoutMs ?? 15000) + 5000
                : Number(
                    args.options['request-timeout'] ??
                      args.options.timeout ??
                      command.timeoutMs ??
                      20000,
                  )),
            timeoutIsTotal:
              callOptions?.timeoutMs !== undefined ||
              (args.options['request-timeout'] ?? args.options.timeout) !== undefined,
            fetch: io.fetch,
            signal: callOptions?.signal ?? io.signal,
            errorTargets: command.errorTargets,
            inputOptions: commandForOperation(operationId)?.options,
          },
        )
        if (op.kind === 'query' && !callOptions?.fresh) {
          reads.set(key, pending)
        }
        return pending
      }
      // A field an older Worker would refuse or silently drop fails here, before it is sent.
      const requireWireFeatures = wireFeatureGate(call, {
        commandPath: command.path.join(' ') === 'api call' ? undefined : command.path.join(' '),
        options: command.options,
        args,
      })
      const selfSelected = Object.values(args.options).flat().includes('@self')
      const identity = sessionIdentity(io.env, call)
      if (id) {
        await requireBoundedAgentSpawningForRequest(id, input, identity, call, 'before_selectors')
      }
      if (!command.resolveInExecute) {
        await resolveSelectors(command, args, io, call, identity)
      }
      input = command.buildInput?.(args, io.env)
      mutationStarted ||= command.mutation === true
      result = command.execute
        ? await command.execute({
            ...args,
            io,
            input,
            prepared,
            invoke: call,
            connection,
            selfSelected,
            argv: nextWords,
            whoami: identity.whoami,
            self: identity.self,
          })
        : await call(id as OperationId, input)
    } catch (error) {
      if (mutationStarted || !command.recoverPreflight) {
        throw error
      }
      result = command.recoverPreflight(error, { ...args, io, prepared })
      if (result === undefined) {
        throw error
      }
    }
    if (command.stream) {
      return Number(result)
    }
    const computed = command.outputValue ? command.outputValue(result) : result
    // Every --dry-run: dryRun first in the result and one "Dry run: … Nothing was changed." line.
    const dryRun =
      takesDryRun(command) && args.options['dry-run'] === true
        ? presentDryRun(command, computed, args.options)
        : undefined
    const outputValue = dryRun ? dryRun.value : computed
    // Every `next` in the result leaves the process here, in its one spelling for the caller's shell.
    const value = renderNextIn(
      resultIntentNext(
        command.scopedList ? withScopeNext(outputValue, nextWords, io.env) : outputValue,
        intent,
        commands,
        io.env,
      ),
      shellFlavour(io.env),
      canonicalNext,
    )
    // Apply display defaults only after execution: selectors and internal reads stay complete.
    if (args.options.limit === undefined && renderSpec?.defaultLimit && !args.options.full) {
      args.options.limit = renderSpec.defaultLimit
    }
    const output = args.options.quiet
      ? command.quietIdPath
        ? quietId(get(value, command.quietIdPath))
        : ''
      : args.options.output === 'text' && renderSpec
        ? renderText(value, renderSpec, io.stdout.isTTY === true)
        : command.textOutput && !args.options.output && args.options.fields === undefined
          ? (command.textOutput(value, {
              io,
              options: args.options,
              render: () => render(value, args.options, renderSpec),
            }) ?? render(value, args.options, renderSpec))
          : render(value, args.options, renderSpec)
    const notice =
      nodeFieldNotice(value, args.options, renderSpec) ??
      listFieldNotice(value, args.options, renderSpec)
    if (notice) {
      noticeLine(io, notice)
    }
    const tableListKey = args.options.output === 'table' ? renderSpec?.listKey : undefined
    const listNotice =
      renderSpec?.defaultLimit && renderSpec.listKey
        ? cappedListNotice(value, args.options.limit, renderSpec.listKey)
        : listLimitNotice(
            tableListKey ? get(value, tableListKey) : value,
            args.options.limit,
            command.path.join(' ') === 'api ops'
              ? args.options.domains
                ? 'domains'
                : 'operations'
              : (tableListKey ?? 'items'),
          )
    if (listNotice) {
      noticeLine(io, listNotice)
    }
    if (dryRun) {
      noticeLine(io, dryRun.sentence)
    }
    const madeRoom = dryRun ? undefined : madeRoomNotice(command.path, value)
    if (madeRoom) {
      noticeLine(io, madeRoom)
    }
    if (args.options.quiet) {
      for (const line of quietFacts(value)) {
        noticeLine(io, line)
      }
    }
    io.stdout.write(output)
    if (id === 'agent.delivery.get') {
      const delivery = result as { available?: boolean; status?: string }
      return delivery.available && delivery.status === 'submitted' ? 0 : 1
    }
    return command.exitCode?.(result) ?? 0
  } catch (error) {
    const failure =
      scope && io.signal?.aborted && io.signal.reason instanceof CliError ? io.signal.reason : error
    let cliError =
      failure instanceof CliError
        ? failure
        : new CliError(
            'cli.failed',
            1,
            failure instanceof Error ? failure.message : String(failure),
          )
    if (promptCommand && !invokeStarted && cliError.code === 'cli.interrupted') {
      cliError = new CliError(
        'cli.interrupted',
        130,
        'Interrupted before delivery began. Nothing was sent.',
        'Retry when ready.',
      )
    }
    if (check) {
      check.refusal = cliError
      check.path = resolved?.path
      return cliError.exitCode
    }
    cliError = withIncludingSelfNext(withSelectorNext(cliError, nextWords), nextWords, resolved)
    if (creates) {
      cliError = withRefusedCreateNext(cliError, nextWords)
    }
    cliError = withPreviewNext(cliError, nextWords, commands)
    cliError = withIntentNext(cliError, intent, commands, io.env)
    const caller = io
    cliError = await withAcceptedNext(
      cliError,
      words => ownRefusal(words, caller),
      line => renderNextIn({ next: [line] }, shellFlavour(caller.env), canonicalNext).next[0],
    )
    printError(io, cliError, json, !mutationStarted, canonicalNext)
    return cliError.exitCode
  } finally {
    scope?.dispose()
  }
}

/**
 * "opencove help [words]" prints what "opencove [words] --help" prints; a single word that is a
 * bundled skill topic and not a command prints that topic, like "opencove skill <topic>".
 */
async function helpWord(
  argv: string[],
  typed: string[],
  io: CliIo,
  check?: LineCheck,
): Promise<number> {
  // "help tasks" is "help task": a plural noun is read as its singular.
  const words = singularFirstNoun(commands, typed)
  const command = resolveCommandPath(commands, words)
  const topic = words.length === 1 && !command ? topicHelp(words[0], commands) : undefined
  if (topic) {
    io.stdout.write(topic)
    return 0
  }
  if (!words.length || knownGroupDepth(commands, words) === words.length || command) {
    io.stdout.write(help(commands, command ? command.path : words))
    return 0
  }
  const skill = resolveCommandPath(commands, ['skill'])
  if (skill && words.length === 1 && isSkillTopic(skill, words[0], io)) {
    const at = argv.indexOf('help')
    return runGuarded([...argv.slice(0, at), 'skill', ...argv.slice(at + 1)], io, check)
  }
  throw unknownCommandError(
    commands,
    words,
    pathLength => ({ options: {}, negated: new Set(), positionals: words.slice(pathLength) }),
    new Set(Object.keys(globals)),
  )
}

function isSkillTopic(skill: Command, topic: string, io: CliIo): boolean {
  try {
    skill.validateBeforeConnect?.({ options: {}, positionals: [topic] }, io.env)
    return true
  } catch {
    return false
  }
}
